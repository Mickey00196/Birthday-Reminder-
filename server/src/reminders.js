import crypto from "node:crypto";
import { localParts, addDays, minutesOf, ageOn, formatDateNl, weekdayNl, formatDateEn, weekdayEn, isLeap } from "./dates.js";
import { getOrCreateSuggestion } from "./suggestions.js";
import { sendMail, reminderMail } from "./mail.js";

const RETRY_AFTER_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 2;

export const publicUrl = () => (process.env.PUBLIC_URL || `http://localhost:${process.env.PORT || 3000}`).replace(/\/$/, "");
export const appUrl = () => (process.env.APP_URL || publicUrl()).replace(/\/$/, "");

/** Contacten van een gebruiker die op `target` jarig zijn (incl. 29 feb -> 28 feb). */
export async function birthdaysOn(db, userId, target) {
  const leap = target.month === 2 && target.day === 28 && !isLeap(target.year);
  const { rows } = await db.query(
    `select * from contacts where user_id=$1 and reminders_enabled
       and ((birth_month=$2 and birth_day=$3) or ($4 and birth_month=2 and birth_day=29))
     order by name`,
    [userId, target.month, target.day, leap],
  );
  return rows;
}

export async function createReminderLink(db, userId, contactId, birthdayDate) {
  const token = crypto.randomBytes(9).toString("base64url");
  const expires = new Date(Date.parse(birthdayDate + "T00:00:00Z") + 14 * 864e5);
  await db.query("insert into reminder_links (token,user_id,contact_id,birthday_date,expires_at) values ($1,$2,$3,$4,$5)", [token, userId, contactId, birthdayDate, expires]);
  return `${publicUrl()}/r/${token}`;
}

function whenLabel(offset, target, lang = "nl") {
  if (lang === "en") {
    if (offset === 0) return "today";
    if (offset === 1) return `tomorrow (${formatDateEn(target)})`;
    return `next ${weekdayEn(target.date)} (${formatDateEn(target)})`;
  }
  if (offset === 0) return "vandaag";
  if (offset === 1) return `morgen (${formatDateNl(target)})`;
  return `volgende week ${weekdayNl(target.date)} (${formatDateNl(target)})`;
}

/** Mag dit contact op dit kanaal (nog) een reminder krijgen? */
async function shouldSend(db, contactId, birthdayDate, offset, channel, now) {
  const { rows } = await db.query(
    "select status, attempts, sent_at from reminder_log where contact_id=$1 and birthday_date=$2 and offset_days=$3 and channel=$4",
    [contactId, birthdayDate, offset, channel],
  );
  const r = rows[0];
  if (!r) return true;
  if (r.status === "sent") return false;
  return r.attempts < MAX_ATTEMPTS && now - new Date(r.sent_at) >= RETRY_AFTER_MS;
}

async function log(db, { userId, contactId, birthdayDate, offset, channel, status, providerId, error }) {
  await db.query(
    `insert into reminder_log (user_id,contact_id,birthday_date,offset_days,channel,status,provider_message_id,error)
     values ($1,$2,$3,$4,$5,$6,$7,$8)
     on conflict (contact_id,birthday_date,offset_days,channel) do update
       set status=excluded.status, provider_message_id=excluded.provider_message_id, error=excluded.error,
           attempts=reminder_log.attempts+1, sent_at=now()`,
    [userId, contactId, birthdayDate, offset, channel, status, providerId ?? null, error ?? null],
  );
}

async function upcomingThisWeek(db, userId, today, exclude, lang = "nl") {
  const out = [];
  for (let i = 1; i <= 6 && out.length < 5; i++) {
    const t = addDays(today, i);
    for (const c of await birthdaysOn(db, userId, t)) {
      if (exclude.has(c.id) || out.length >= 5) continue;
      out.push({ name: c.name, label: lang === "en" ? (i === 1 ? "tomorrow" : `${weekdayEn(t.date)} ${formatDateEn(t)}`) : (i === 1 ? "morgen" : `${weekdayNl(t.date)} ${formatDateNl(t)}`) });
    }
  }
  return out;
}

/** Stuurt de mail voor één gebruiker en één moment. Geeft het aantal verstuurde reminders. */
async function processUserOffset(db, profile, today, offset, now) {
  const target = addDays(today, offset);
  const contacts = await birthdaysOn(db, profile.id, target);
  if (!contacts.length) return 0;

  let sent = 0;
  const lang = profile.default_language === "en" ? "en" : "nl";
  if (profile.channel_email) {
    const due = [];
    for (const c of contacts) if (await shouldSend(db, c.id, target.date, offset, "email", now)) due.push(c);
    if (due.length) {
      const items = [];
      for (const c of due) {
        const suggestion = offset === 0 ? (await getOrCreateSuggestion(db, c, profile, target.year)).text : null;
        const sendUrl = offset === 0 ? await createReminderLink(db, profile.id, c.id, target.date) : null;
        items.push({ contactId: c.id, name: c.name, age: ageOn(c.birth_year, target.year), suggestion, sendUrl, when: whenLabel(offset, target, lang) });
      }
      const upcoming = offset === 0 ? await upcomingThisWeek(db, profile.id, today, new Set(due.map((c) => c.id)), lang) : [];
      const mail = reminderMail({ offset, items, upcoming, appUrl: appUrl(), lang });
      try {
        const r = await sendMail({ to: profile.email, ...mail });
        for (const c of due) await log(db, { userId: profile.id, contactId: c.id, birthdayDate: target.date, offset, channel: "email", status: "sent", providerId: r.id });
        sent += due.length;
      } catch (e) {
        console.error(`[reminders] mail naar gebruiker ${profile.id} mislukt:`, e.message);
        for (const c of due) await log(db, { userId: profile.id, contactId: c.id, birthdayDate: target.date, offset, channel: "email", status: "failed", error: e.message });
      }
    }
  }
  // WhatsApp (bouwstap 5) volgt zodra de provider gekozen is.
  return sent;
}

/** Eén ronde: voor iedereen bij wie het lokale tijdstip bereikt is. Veilig om vaak/dubbel te draaien. */
export async function runReminders(db, now = new Date()) {
  const { rows: profiles } = await db.query("select * from profiles where channel_email or channel_whatsapp");
  let total = 0;
  for (const p of profiles) {
    let lp;
    try { lp = localParts(now, p.timezone); } catch { lp = localParts(now, "Europe/Amsterdam"); }
    if (lp.hour * 60 + lp.minute < minutesOf(p.notify_time)) continue;
    for (const offset of p.reminder_offsets || [0]) {
      try { total += await processUserOffset(db, p, lp.date, offset, now); }
      catch (e) { console.error(`[reminders] fout bij gebruiker ${p.id}:`, e); }
    }
  }
  return total;
}

/** Testreminder: een voorbeeldmail met de eerstvolgende jarige (of een voorbeeld). */
export async function sendTestReminder(db, profile) {
  const lp = localParts(new Date(), profile.timezone);
  const lang = profile.default_language === "en" ? "en" : "nl";
  const when = lang === "en" ? "today (test)" : "vandaag (test)";
  const { rows } = await db.query("select * from contacts where user_id=$1 order by created_at limit 1", [profile.id]);
  const c = rows[0];
  const item = c
    ? { contactId: c.id, name: c.name, age: ageOn(c.birth_year, lp.year), suggestion: (await getOrCreateSuggestion(db, c, profile, lp.year)).text, sendUrl: await createReminderLink(db, profile.id, c.id, lp.date), when }
    : { contactId: "", name: "Sophie", age: 29, suggestion: lang === "en" ? "Happy birthday Sophie! Hope you have a wonderful day. 🥂" : "Gefeliciteerd Sophie! Ik hoop dat je een topdag hebt. 🥂", sendUrl: appUrl(), when };
  const mail = reminderMail({ offset: 0, items: [item], upcoming: [], appUrl: appUrl(), lang });
  return sendMail({ to: profile.email, ...mail, subject: `[Test] ${mail.subject}` });
}
