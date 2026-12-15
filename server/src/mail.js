// E-mail via de HTTP-API van Resend. (Railway blokkeert uitgaande SMTP op Free/Hobby, dus geen Gmail-SMTP.)
// Zonder eigen domein mag Resend alleen naar het e-mailadres van je eigen Resend-account sturen.

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export async function sendMail({ to, subject, html, text }) {
  const key = process.env.RESEND_API_KEY;
  if (globalThis.__jarigMailSink) { globalThis.__jarigMailSink.push({ to, subject, html, text }); return { id: "test" }; }
  if (!key) {
    console.log(`[mail] RESEND_API_KEY ontbreekt, mail niet verstuurd: "${subject}" -> ${to}`);
    if (process.env.NODE_ENV === "production") throw new Error("E-mail is nog niet ingesteld (RESEND_API_KEY).");
    return { id: "dev" };
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: process.env.MAIL_FROM || "Birthdays <onboarding@resend.dev>", to: [to], subject, html, text }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Resend ${res.status}: ${body.message || "onbekende fout"}`);
  return { id: body.id };
}

// Kleuren uit het Birthdays-design (achtergrond, lavendel, inkt).
const BG = "#FAF9FC", LAVENDER = "#BEACF8", INK = "#17151E", MUTED = "#6B6878", LINE = "#ECEAF2";

const shell = (inner, lang = "nl") => `<!doctype html><html lang="${lang}"><body style="margin:0;background:${BG};font-family:-apple-system,Segoe UI,Roboto,sans-serif;color:${INK}">
<div style="max-width:520px;margin:0 auto;padding:24px">${inner}</div></body></html>`;

const button = (href, label, primary = true) =>
  `<a href="${esc(href)}" style="display:inline-block;padding:10px 18px;border-radius:999px;text-decoration:none;font-weight:600;font-size:14px;${primary ? `background:${INK};color:#fff` : `background:#fff;color:${INK};border:1px solid ${LINE}`}">${esc(label)}</a>`;

export const brand = (lang) => (lang === "en" ? "Birthdays" : "Jarig");

/** Inlogmail met link (web) én 6-cijferige code (iOS-app). */
export function magicLinkMail(link, code, lang = "nl") {
  const codeBlock = code
    ? `<p style="font-size:32px;letter-spacing:8px;font-weight:700;margin:16px 0;font-variant-numeric:tabular-nums">${esc(code)}</p>`
    : "";
  if (lang === "en") return {
    subject: code ? `Your Birthdays sign-in code: ${code}` : "Your Birthdays sign-in link",
    text: `${code ? `Your sign-in code: ${code}\n\n` : ""}Or open this link to sign in (valid for 15 minutes):\n${link}\n\nDidn't request this? You can ignore this email.`,
    html: shell(`<h1 style="font-size:22px;margin:0 0 8px">Sign in to Birthdays</h1>
${code ? `<p style="font-size:16px;color:${MUTED};margin:0">Enter this code in the app. It's valid for 15 minutes.</p>${codeBlock}` : ""}
<p style="margin:24px 0">${button(link, "Sign in on the web", !code)}</p>
<p style="font-size:14px;color:${MUTED}">Didn't request this? You can ignore this email.</p>`, "en"),
  };
  return {
    subject: code ? `Je inlogcode voor Jarig: ${code}` : "Je inloglink voor Jarig",
    text: `${code ? `Je inlogcode: ${code}\n\n` : ""}Klik op deze link om in te loggen bij Jarig (15 minuten geldig):\n${link}\n\nHeb je dit niet aangevraagd? Dan kun je deze mail negeren.`,
    html: shell(`<h1 style="font-size:20px;margin:0 0 16px">Inloggen bij Jarig</h1>
<p style="font-size:16px;color:${MUTED}">Tik op de knop om in te loggen. De link is 15 minuten geldig.</p>
<p style="margin:24px 0">${button(link, "Inloggen")}</p>
${code ? `<p style="font-size:14px;color:${MUTED};margin:0">Of vul deze code in de app in:</p>${codeBlock}` : ""}
<p style="font-size:14px;color:${MUTED}">Heb je dit niet aangevraagd? Dan kun je deze mail negeren.</p>`),
  };
}

const initials = (n) => String(n).replace(/,/g, " ").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("");

const S = {
  nl: {
    and: "en",
    todayAge: (who, age) => `🎂 ${who} wordt vandaag ${age}`,
    today: (who, n) => `🎂 ${who} ${n === 1 ? "is" : "zijn"} vandaag jarig`,
    ahead: (who, n, offset) => `📅 ${who} ${n === 1 ? "is" : "zijn"} ${offset === 1 ? "morgen" : "volgende week"} jarig`,
    turns: (age) => `wordt ${age}`,
    send: "Stuur via WhatsApp", other: "Andere tekst", gift: "Nog een cadeautje of kaartje regelen?",
    thisWeek: "Deze week nog jarig", settings: "Instellingen", unsubscribe: "Afmelden voor mails",
    textToday: (i) => `${i.name}${i.age ? ` wordt vandaag ${i.age}` : " is vandaag jarig"}!\nIdee: "${i.suggestion}"\nStuur via WhatsApp: ${i.sendUrl}`,
    textAhead: (i) => `${i.name} is ${i.when} jarig${i.age ? ` en wordt ${i.age}` : ""}. Nog een cadeautje of kaartje regelen?`,
    settingsPath: "/instellingen",
  },
  en: {
    and: "and",
    todayAge: (who, age) => `🎂 ${who} turns ${age} today`,
    today: (who, n) => (n === 1 ? `🎂 It's ${who}'s birthday today` : `🎂 ${who} have birthdays today`),
    ahead: (who, n, offset) => `📅 ${who}${n === 1 ? "'s birthday is" : " have birthdays"} ${offset === 1 ? "tomorrow" : "next week"}`,
    turns: (age) => `turns ${age}`,
    send: "Send via WhatsApp", other: "Other message", gift: "Time to sort out a card or gift?",
    thisWeek: "Also this week", settings: "Settings", unsubscribe: "Unsubscribe from emails",
    textToday: (i) => `${i.age ? `${i.name} turns ${i.age} today` : `It's ${i.name}'s birthday today`}!\nIdea: "${i.suggestion}"\nSend via WhatsApp: ${i.sendUrl}`,
    textAhead: (i) => `${i.name}'s birthday is ${i.when}${i.age ? ` (turning ${i.age})` : ""}. Time to sort out a card or gift?`,
    settingsPath: "/instellingen",
  },
};

/**
 * items: [{ name, age, suggestion, sendUrl, when }]  (when = "vandaag"/"today" of bv. "next Tuesday (March 21)")
 * upcoming: [{ name, label }] max 5
 */
export function reminderMail({ offset, items, upcoming, appUrl, lang = "nl" }) {
  const L = S[lang === "en" ? "en" : "nl"];
  const names = items.map((i) => i.name);
  const who = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} ${L.and} ${names.at(-1)}`;
  let subject;
  if (offset === 0) subject = items.length === 1 && items[0].age ? L.todayAge(who, items[0].age) : L.today(who, items.length);
  else subject = L.ahead(who, items.length, offset);

  const cards = items.map((i) => `<div style="background:#fff;border:1px solid ${LINE};border-radius:20px;padding:16px;margin:0 0 12px">
<div style="display:flex;align-items:center;gap:12px">
<div style="width:40px;height:40px;border-radius:20px;background:${LAVENDER};color:${INK};font-weight:600;line-height:40px;text-align:center">${esc(initials(i.name))}</div>
<div><div style="font-weight:600;font-size:16px">${esc(i.name)}</div><div style="color:${MUTED};font-size:14px">${esc(i.when)}${i.age ? ` · ${L.turns(i.age)}` : ""}</div></div></div>
${offset === 0 ? `<p style="font-size:15px;margin:12px 0">“${esc(i.suggestion)}”</p>
<div>${button(i.sendUrl, L.send)} &nbsp; ${button(`${appUrl}/contact/${i.contactId}`, L.other, false)}</div>` : `<p style="font-size:15px;margin:12px 0 0;color:${MUTED}">${L.gift}</p>`}
</div>`).join("");

  const up = upcoming?.length
    ? `<h2 style="font-size:14px;color:${MUTED};margin:24px 0 8px;font-weight:600">${L.thisWeek}</h2>
<div style="font-size:14px">${upcoming.slice(0, 5).map((u) => `<div style="padding:4px 0">${esc(u.name)} <span style="color:${MUTED}">· ${esc(u.label)}</span></div>`).join("")}</div>`
    : "";

  const footer = `<p style="font-size:12px;color:${MUTED};margin-top:32px"><a href="${appUrl}${L.settingsPath}" style="color:${MUTED}">${L.settings}</a> · <a href="${appUrl}${L.settingsPath}#email" style="color:${MUTED}">${L.unsubscribe}</a></p>`;

  const text = items.map((i) => (offset === 0 ? L.textToday(i) : L.textAhead(i))).join("\n\n")
    + (upcoming?.length ? `\n\n${L.thisWeek}:\n${upcoming.slice(0, 5).map((u) => `- ${u.name} (${u.label})`).join("\n")}` : "")
    + `\n\n${L.settings}: ${appUrl}${L.settingsPath}`;

  return { subject, html: shell(cards + up + footer, lang === "en" ? "en" : "nl"), text };
}
