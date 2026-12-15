import crypto from "node:crypto";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { isValidBirthday, isValidNotifyTime, isValidTimezone, normalizePhone, localParts } from "./dates.js";
import { sendMail, magicLinkMail } from "./mail.js";
import { getOrCreateSuggestion } from "./suggestions.js";
import { publicUrl, appUrl, sendTestReminder } from "./reminders.js";

const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
const token = () => crypto.randomBytes(32).toString("base64url");
const SESSION_DAYS = 90;
const COOKIE = "jarig_session";
const secureCookie = () => (process.env.PUBLIC_URL || "").startsWith("https://");
const RELATIONS = ["vriend", "familie", "collega", "anders"];
const TONES = ["luchtig", "warm", "grappig"];
// De iOS-app (Engels) noemt de tonen Short / Personal / Funny; intern blijven de bestaande waarden.
const TONE_ALIASES = { short: "luchtig", personal: "warm", funny: "grappig" };
export const normTone = (t) => (typeof t === "string" ? TONE_ALIASES[t.toLowerCase()] || t : t);
const MAX_CODE_ATTEMPTS = 5;
const LANGS = ["nl", "en"];

// `code` is een vaste, taalonafhankelijke foutcode, zodat de iOS-app zelf (Engelse) teksten kan tonen.
class HttpError extends Error { constructor(status, message, code) { super(message); this.status = status; this.code = code; } }
const bad = (msg, code) => { throw new HttpError(400, msg, code); };

const PROFILE_FIELDS = "id,email,whatsapp_number,(whatsapp_verified_at is not null) as whatsapp_verified,whatsapp_verified_at,whatsapp_opt_in_at,timezone,notify_time,reminder_offsets,channel_whatsapp,channel_email,default_tone,default_language,onboarded,created_at";
const CONTACT_FIELDS = "id,name,birth_day,birth_month,birth_year,relation,phone,language,tone,notes,reminders_enabled,created_at";

/** Controleert en normaliseert contactvelden. partial=true voor PATCH. */
export function cleanContact(input, partial = false) {
  const out = {};
  const has = (k) => Object.prototype.hasOwnProperty.call(input, k);
  if (!partial || has("name")) {
    const name = String(input.name ?? "").trim();
    if (!name) bad("Vul een naam in.");
    if (name.length > 120) bad("Naam is te lang.");
    out.name = name;
  }
  if (!partial || has("birth_day") || has("birth_month") || has("birth_year")) {
    const day = Number(input.birth_day), month = Number(input.birth_month);
    const year = input.birth_year === null || input.birth_year === "" || input.birth_year === undefined ? null : Number(input.birth_year);
    if (!isValidBirthday(day, month, year)) bad("Die datum bestaat niet.");
    Object.assign(out, { birth_day: day, birth_month: month, birth_year: year });
  }
  if (has("relation")) { if (!RELATIONS.includes(input.relation)) bad("Onbekende relatie."); out.relation = input.relation; }
  if (has("phone")) out.phone = input.phone ? String(input.phone).trim().slice(0, 40) : null;
  if (has("language")) { if (input.language && !LANGS.includes(input.language)) bad("Onbekende taal."); out.language = input.language || null; }
  if (has("tone")) { const t = normTone(input.tone); if (t && !TONES.includes(t)) bad("Onbekende toon."); out.tone = t || null; }
  if (has("notes")) out.notes = input.notes ? String(input.notes).slice(0, 1000) : null;
  if (has("reminders_enabled")) out.reminders_enabled = !!input.reminders_enabled;
  return out;
}

const csvField = (v) => { v = v == null ? "" : String(v); return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
const pad = (n) => String(n).padStart(2, "0");

export function createApp(db) {
  const app = new Hono();
  const origins = (process.env.APP_URL || "").split(",").map((s) => s.trim().replace(/\/$/, "")).filter(Boolean);

  app.use("/api/*", cors({
    origin: (o) => (!origins.length || origins.includes(o) ? o : null),
    allowHeaders: ["Content-Type", "Authorization"],
    allowMethods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
    credentials: true,
    maxAge: 86400,
  }));

  app.onError((err, c) => {
    if (err instanceof HttpError) return c.json(err.code ? { error: err.message, code: err.code } : { error: err.message }, err.status);
    console.error(err);
    return c.json({ error: "Er ging iets mis. Probeer het later opnieuw." }, 500);
  });

  app.get("/health", (c) => c.json({ ok: true }));

  // ---------------------------------------------------------------- auth
  async function createSession(userId) {
    const t = token();
    await db.query("insert into sessions (token_hash,user_id,expires_at) values ($1,$2,now() + interval '90 days')", [sha(t), userId]);
    return t;
  }
  async function upsertProfile(email) {
    const { rows } = await db.query(
      `insert into profiles (email) values ($1) on conflict (email) do update set email=excluded.email returning id`, [email]);
    return rows[0].id;
  }
  const finishLogin = async (c, email) => {
    const id = await upsertProfile(email.toLowerCase());
    const t = await createSession(id);
    setCookie(c, COOKIE, t, { httpOnly: true, secure: secureCookie(), sameSite: "Lax", path: "/", maxAge: SESSION_DAYS * 86400 });
    return c.redirect(`${appUrl()}/welkom`);
  };
  const loginError = (c, msg) => c.redirect(`${appUrl()}/welkom?fout=${encodeURIComponent(msg)}`);

  const lastMagic = new Map();
  app.post("/api/auth/magic-link", async (c) => {
    const { email, language } = await c.req.json().catch(() => ({}));
    const e = String(email || "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) bad("Vul een geldig e-mailadres in.", "invalid_email");
    if (Date.now() - (lastMagic.get(e) || 0) < 60_000) throw new HttpError(429, "Even geduld, je kunt over een minuut een nieuwe link aanvragen.", "rate_limited");
    lastMagic.set(e, Date.now());
    const t = token();
    const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
    // Een nieuwe aanvraag maakt oudere, ongebruikte codes voor dit adres ongeldig.
    await db.query("update magic_links set expires_at=now() where email=$1 and used_at is null and expires_at > now()", [e]);
    await db.query("insert into magic_links (token_hash,email,expires_at,code_hash) values ($1,$2,now() + interval '15 minutes',$3)", [sha(t), e, sha(`${e}:${code}`)]);
    const mail = magicLinkMail(`${publicUrl()}/api/auth/callback?token=${t}`, code, language === "en" ? "en" : "nl");
    await sendMail({ to: e, ...mail });
    return c.json({ ok: true });
  });

  app.get("/api/auth/callback", async (c) => {
    const t = c.req.query("token") || "";
    const { rows } = await db.query(
      "update magic_links set used_at=now() where token_hash=$1 and used_at is null and expires_at > now() returning email", [sha(t)]);
    if (!rows[0]) return loginError(c, "Deze link is verlopen of al gebruikt. Vraag een nieuwe aan.");
    return finishLogin(c, rows[0].email);
  });

  // Native app: zelfde mail, maar de gebruiker typt de 6-cijferige code in. Geeft een bearer-token terug
  // (opslaan in de iOS Keychain), geen cookie. Max. 5 pogingen per code, 15 minuten geldig.
  app.post("/api/auth/verify-code", async (c) => {
    const { email, code } = await c.req.json().catch(() => ({}));
    const e = String(email || "").trim().toLowerCase();
    const k = String(code || "").replace(/\D/g, "");
    if (!e || k.length !== 6) bad("Vul de 6 cijfers uit de mail in.", "invalid_code");
    const { rows } = await db.query(
      `select token_hash, code_hash, attempts from magic_links
        where email=$1 and used_at is null and expires_at > now() and code_hash is not null
        order by expires_at desc limit 1`, [e]);
    const row = rows[0];
    if (!row || row.attempts >= MAX_CODE_ATTEMPTS) throw new HttpError(400, "Deze code is verlopen. Vraag een nieuwe aan.", "code_expired");
    const ok = crypto.timingSafeEqual(Buffer.from(row.code_hash), Buffer.from(sha(`${e}:${k}`)));
    if (!ok) {
      await db.query("update magic_links set attempts=attempts+1 where token_hash=$1", [row.token_hash]);
      throw new HttpError(400, "Die code klopt niet.", "invalid_code");
    }
    const { rowCount } = await db.query("update magic_links set used_at=now() where token_hash=$1 and used_at is null", [row.token_hash]);
    if (!rowCount) throw new HttpError(400, "Deze code is verlopen. Vraag een nieuwe aan.", "code_expired");
    const id = await upsertProfile(e);
    const t = await createSession(id);
    return c.json({ token: t, expires_in_days: SESSION_DAYS, profile: await me(id) });
  });

  const oauthStates = new Map();
  app.get("/api/auth/google", (c) => {
    if (!process.env.GOOGLE_CLIENT_ID) throw new HttpError(501, "Inloggen met Google is nog niet ingesteld.");
    const state = token(); oauthStates.set(state, Date.now());
    const q = new URLSearchParams({
      client_id: process.env.GOOGLE_CLIENT_ID, redirect_uri: `${publicUrl()}/api/auth/google/callback`,
      response_type: "code", scope: "openid email", state, prompt: "select_account",
    });
    return c.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${q}`);
  });
  app.get("/api/auth/google/callback", async (c) => {
    const state = c.req.query("state"); const started = oauthStates.get(state); oauthStates.delete(state);
    if (!started || Date.now() - started > 600_000) return loginError(c, "Inloggen is verlopen, probeer het opnieuw.");
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ code: c.req.query("code") || "", client_id: process.env.GOOGLE_CLIENT_ID, client_secret: process.env.GOOGLE_CLIENT_SECRET || "", redirect_uri: `${publicUrl()}/api/auth/google/callback`, grant_type: "authorization_code" }),
    });
    const tok = await res.json();
    if (!res.ok || !tok.id_token) return loginError(c, "Inloggen met Google is mislukt.");
    const claims = JSON.parse(Buffer.from(tok.id_token.split(".")[1], "base64url").toString()); // direct van Google over TLS ontvangen
    if (!claims.email || !claims.email_verified) return loginError(c, "Je Google-e-mailadres is niet geverifieerd.");
    return finishLogin(c, claims.email);
  });

  // Alles hieronder vereist een sessie (Authorization: Bearer <token>).
  const auth = async (c, next) => {
    const h = c.req.header("Authorization") || "";
    const t = h.startsWith("Bearer ") ? h.slice(7) : getCookie(c, COOKIE) || "";
    if (!t) throw new HttpError(401, "Niet ingelogd.");
    const { rows } = await db.query(
      `select p.* from sessions s join profiles p on p.id=s.user_id where s.token_hash=$1 and s.expires_at > now()`, [sha(t)]);
    if (!rows[0]) throw new HttpError(401, "Niet ingelogd.");
    c.set("user", rows[0]); c.set("tokenHash", sha(t));
    await next();
  };
  for (const p of ["/api/me", "/api/me/*", "/api/contacts", "/api/contacts/*", "/api/export.csv", "/api/auth/logout"]) app.use(p, auth);

  app.post("/api/auth/logout", async (c) => {
    await db.query("delete from sessions where token_hash=$1", [c.get("tokenHash")]);
    deleteCookie(c, COOKIE, { path: "/" });
    return c.json({ ok: true });
  });

  // ---------------------------------------------------------------- profiel
  const me = async (id) => (await db.query(`select ${PROFILE_FIELDS} from profiles where id=$1`, [id])).rows[0];
  app.get("/api/me", async (c) => c.json(await me(c.get("user").id)));

  app.patch("/api/me", async (c) => {
    const b = await c.req.json().catch(() => ({}));
    const u = c.get("user"); const set = {};
    if ("timezone" in b) { if (!isValidTimezone(b.timezone)) bad("Onbekende tijdzone."); set.timezone = b.timezone; }
    if ("notify_time" in b) { if (!isValidNotifyTime(b.notify_time)) bad("Kies een tijdstip in stappen van 15 minuten."); set.notify_time = b.notify_time; }
    if ("reminder_offsets" in b) {
      const o = [...new Set((b.reminder_offsets || []).map(Number))];
      if (!o.length || o.some((x) => ![0, 1, 7].includes(x))) bad("Kies 1 tot 3 momenten: de dag zelf, 1 dag of 1 week van tevoren.");
      set.reminder_offsets = o.sort((a, b2) => a - b2);
    }
    for (const k of ["channel_whatsapp", "channel_email", "onboarded"]) if (k in b) set[k] = !!b[k];
    const chW = set.channel_whatsapp ?? u.channel_whatsapp, chE = set.channel_email ?? u.channel_email;
    if (!chW && !chE) bad("Minstens één kanaal moet aan staan.");
    if (set.channel_whatsapp && !u.whatsapp_verified_at) bad("Verifieer eerst je WhatsApp-nummer.");
    if ("default_tone" in b) { const t = normTone(b.default_tone); if (!TONES.includes(t)) bad("Onbekende toon."); set.default_tone = t; }
    if ("default_language" in b) { if (!LANGS.includes(b.default_language)) bad("Onbekende taal."); set.default_language = b.default_language; }
    if ("whatsapp_number" in b) {
      const n = b.whatsapp_number ? normalizePhone(b.whatsapp_number) : null;
      if (b.whatsapp_number && !n) bad("Dat telefoonnummer klopt niet.");
      set.whatsapp_number = n ? `+${n}` : null;
      if (set.whatsapp_number !== u.whatsapp_number) set.whatsapp_verified_at = null;
    }
    if ("whatsapp_opt_in" in b) set.whatsapp_opt_in_at = b.whatsapp_opt_in ? new Date() : null;
    if ("email" in b && b.email !== u.email) bad("Je e-mailadres wijzigen kan nog niet; log in met het nieuwe adres.");
    const keys = Object.keys(set);
    if (keys.length) await db.query(`update profiles set ${keys.map((k, i) => `${k}=$${i + 2}`).join(",")} where id=$1`, [u.id, ...keys.map((k) => set[k])]);
    return c.json(await me(u.id));
  });

  app.post("/api/me/whatsapp/send-code", () => { throw new HttpError(501, "WhatsApp-verificatie komt binnenkort."); });
  app.post("/api/me/whatsapp/verify", () => { throw new HttpError(501, "WhatsApp-verificatie komt binnenkort."); });

  app.post("/api/me/test-reminder", async (c) => {
    const u = c.get("user");
    if (!u.channel_email) bad("Zet e-mail aan om een testreminder te krijgen.");
    await sendTestReminder(db, u);
    return c.json({ ok: true, channels: ["email"] });
  });

  app.delete("/api/me", async (c) => {
    await db.query("delete from profiles where id=$1", [c.get("user").id]); // cascade: contacten, logs, sessies
    deleteCookie(c, COOKIE, { path: "/" });
    return c.json({ ok: true });
  });

  app.get("/api/export.csv", async (c) => {
    const { rows } = await db.query(`select ${CONTACT_FIELDS} from contacts where user_id=$1 order by birth_month,birth_day,name`, [c.get("user").id]);
    const lines = ["naam,datum,telefoon,relatie,notitie", ...rows.map((r) => [r.name, `${pad(r.birth_day)}-${pad(r.birth_month)}${r.birth_year ? `-${r.birth_year}` : ""}`, r.phone, r.relation, r.notes].map(csvField).join(","))];
    return c.body(lines.join("\n") + "\n", 200, { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="jarig-verjaardagen.csv"' });
  });

  // ---------------------------------------------------------------- contacten
  const ownContact = async (c) => {
    const { rows } = await db.query(`select * from contacts where id=$1 and user_id=$2`, [c.req.param("id"), c.get("user").id]).catch(() => ({ rows: [] }));
    if (!rows[0]) throw new HttpError(404, "Contact niet gevonden.");
    return rows[0];
  };
  const pick = (r) => Object.fromEntries(CONTACT_FIELDS.split(",").map((k) => [k, r[k]]));

  app.get("/api/contacts", async (c) => {
    const { rows } = await db.query(`select ${CONTACT_FIELDS} from contacts where user_id=$1 order by birth_month,birth_day,name`, [c.get("user").id]);
    return c.json(rows);
  });

  async function insertContact(userId, d) {
    const { rows } = await db.query(
      `insert into contacts (user_id,name,birth_day,birth_month,birth_year,relation,phone,language,tone,notes,reminders_enabled)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning ${CONTACT_FIELDS}`,
      [userId, d.name, d.birth_day, d.birth_month, d.birth_year, d.relation || "vriend", d.phone ?? null, d.language ?? null, d.tone ?? null, d.notes ?? null, d.reminders_enabled ?? true]);
    return rows[0];
  }

  app.post("/api/contacts", async (c) => {
    const d = cleanContact(await c.req.json().catch(() => ({})));
    return c.json(await insertContact(c.get("user").id, d), 201);
  });

  app.post("/api/contacts/bulk", async (c) => {
    const { contacts, skip_duplicates: skipDup = false } = await c.req.json().catch(() => ({}));
    if (!Array.isArray(contacts) || !contacts.length) bad("Geen verjaardagen om toe te voegen.");
    if (contacts.length > 2000) bad("Maximaal 2.000 verjaardagen per import.");
    const userId = c.get("user").id;
    const cleaned = contacts.map((x, i) => { try { return { ...cleanContact(x), allow: !!x.allow_duplicate }; } catch (e) { bad(`Regel ${i + 1}: ${e.message}`); } });
    const { rows: existing } = await db.query("select lower(name) n, birth_day d, birth_month m from contacts where user_id=$1", [userId]);
    const seen = new Set(existing.map((r) => `${r.n}|${r.d}|${r.m}`));
    const names = new Set(existing.map((r) => r.n));
    const added = []; let skipped = 0;
    const client = await db.connect();
    try {
      await client.query("begin");
      for (const d of cleaned) {
        const key = `${d.name.toLowerCase()}|${d.birth_day}|${d.birth_month}`;
        // De frontend filtert dubbelen al (en "Toch toevoegen" moet erdoor), dus alleen op verzoek overslaan.
        if (skipDup && !d.allow && (seen.has(key) || names.has(d.name.toLowerCase()))) { skipped++; continue; }
        seen.add(key); names.add(d.name.toLowerCase());
        const { rows } = await client.query(
          `insert into contacts (user_id,name,birth_day,birth_month,birth_year,relation,phone,notes) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
          [userId, d.name, d.birth_day, d.birth_month, d.birth_year, d.relation || "vriend", d.phone ?? null, d.notes ?? null]);
        added.push(rows[0].id);
      }
      await client.query("commit");
    } catch (e) { await client.query("rollback"); throw e; } finally { client.release(); }
    return c.json({ added, skipped });
  });

  app.post("/api/contacts/bulk-delete", async (c) => {
    const { ids } = await c.req.json().catch(() => ({}));
    if (!Array.isArray(ids)) bad("Geen contacten opgegeven.");
    const { rowCount } = await db.query("delete from contacts where user_id=$1 and id = any($2::uuid[])", [c.get("user").id, ids]);
    return c.json({ deleted: rowCount });
  });

  app.patch("/api/contacts/:id", async (c) => {
    const cur = await ownContact(c);
    const d = cleanContact(await c.req.json().catch(() => ({})), true);
    const keys = Object.keys(d);
    if (!keys.length) return c.json(pick(cur));
    const { rows } = await db.query(`update contacts set ${keys.map((k, i) => `${k}=$${i + 2}`).join(",")} where id=$1 returning ${CONTACT_FIELDS}`, [cur.id, ...keys.map((k) => d[k])]);
    return c.json(rows[0]);
  });

  app.delete("/api/contacts/:id", async (c) => {
    const cur = await ownContact(c);
    await db.query("delete from contacts where id=$1", [cur.id]);
    return c.json({ ok: true });
  });

  const suggestionYear = (u, contact) => {
    const lp = localParts(new Date(), u.timezone);
    const passed = contact.birth_month < lp.month || (contact.birth_month === lp.month && contact.birth_day < lp.day);
    return passed ? lp.year + 1 : lp.year; // de eerstvolgende verjaardag
  };
  app.get("/api/contacts/:id/suggestion", async (c) => {
    const cur = await ownContact(c); const u = c.get("user"); const year = suggestionYear(u, cur);
    return c.json({ year, ...(await getOrCreateSuggestion(db, cur, u, year)) });
  });
  app.post("/api/contacts/:id/suggestion", async (c) => {
    const cur = await ownContact(c); const u = c.get("user"); const year = suggestionYear(u, cur);
    return c.json({ year, ...(await getOrCreateSuggestion(db, cur, u, year, { force: true })) });
  });
  app.put("/api/contacts/:id/suggestion", async (c) => {
    const cur = await ownContact(c); const u = c.get("user"); const year = suggestionYear(u, cur);
    const { text } = await c.req.json().catch(() => ({}));
    const t = String(text || "").replace(/\s*\n+\s*/g, " ").trim();
    if (!t) bad("Vul een tekst in."); if (t.length > 500) bad("Die tekst is te lang.");
    await db.query(`insert into suggestions (contact_id,year,text,source) values ($1,$2,$3,'user')
      on conflict (contact_id,year) do update set text=excluded.text, source='user'`, [cur.id, year, t]);
    return c.json({ year, text: t, source: "user" });
  });

  app.get("/api/contacts/:id/reminders", async (c) => {
    const cur = await ownContact(c);
    const { rows } = await db.query("select id, birthday_date::text, offset_days, channel, status, error, sent_at from reminder_log where contact_id=$1 order by sent_at desc limit 50", [cur.id]);
    return c.json(rows);
  });

  // ---------------------------------------------------------------- korte link uit de reminder
  app.get("/r/:token", async (c) => {
    const { rows } = await db.query(
      `select l.*, l.birthday_date::text as bdate, c.name, c.phone, c.birth_year, c.relation, c.language, c.tone, c.id as cid, p.default_tone, p.default_language
         from reminder_links l join contacts c on c.id=l.contact_id join profiles p on p.id=l.user_id
        where l.token=$1 and l.expires_at > now()`, [c.req.param("token")]);
    const r = rows[0];
    if (!r) return c.html(page("Link verlopen", "<p>Deze link werkt niet meer. Open Jarig om iemand te feliciteren.</p>"), 410);
    const year = +r.bdate.slice(0, 4);
    const { text } = await getOrCreateSuggestion(db, { id: r.cid, name: r.name, birth_year: r.birth_year, relation: r.relation, language: r.language, tone: r.tone }, { ...r, id: r.user_id }, year);
    const phone = normalizePhone(r.phone);
    if (phone) return c.redirect(`https://wa.me/${phone}?text=${encodeURIComponent(text)}`);
    return c.html(page(`Feliciteer ${r.name}`, `<p style="color:#6B6B6B">Er staat geen telefoonnummer bij ${esc(r.name)}. Kopieer de tekst en stuur hem zelf.</p>
<textarea id="t" rows="5" style="width:100%;font:inherit;padding:12px;border:1px solid #ECECEA;border-radius:14px">${esc(text)}</textarea>
<button onclick="navigator.clipboard.writeText(document.getElementById('t').value).then(()=>this.textContent='Gekopieerd ✓')" style="margin-top:12px;min-height:44px;padding:0 20px;border:0;border-radius:10px;background:#FF5A3C;color:#fff;font:600 16px Inter,sans-serif">Kopieer</button>`));
  });

  return app;
}

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
const page = (title, body) => `<!doctype html><html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} · Jarig</title></head>
<body style="margin:0;background:#FAFAF9;color:#111;font-family:Inter,-apple-system,Segoe UI,Roboto,sans-serif"><main style="max-width:480px;margin:0 auto;padding:24px"><h1 style="font-size:20px">${esc(title)}</h1>${body}</main></body></html>`;
