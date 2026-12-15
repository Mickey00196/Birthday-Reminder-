// Integratietest tegen een echte Postgres. Draait alleen als TEST_DATABASE_URL gezet is.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createPool, migrate } from "../src/db.js";
import { createApp } from "../src/app.js";
import { runReminders } from "../src/reminders.js";

const url = process.env.TEST_DATABASE_URL;
const opts = { skip: !url && "TEST_DATABASE_URL niet gezet" };
let db, app, tokenA, tokenB;
const mails = (globalThis.__jarigMailSink = []);

const call = async (method, path, body, tok = tokenA) => {
  const res = await app.request(path, { method, headers: { "Content-Type": "application/json", ...(tok ? { Cookie: `jarig_session=${tok}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const type = res.headers.get("content-type") || "";
  return { status: res.status, body: type.includes("json") ? await res.json() : await res.text(), headers: res.headers };
};

async function login(email) {
  mails.length = 0;
  assert.equal((await call("POST", "/api/auth/magic-link", { email }, null)).status, 200);
  const link = mails[0].text.match(/https?:\/\/\S+/)[0];
  const res = await app.request(new URL(link).pathname + new URL(link).search);
  assert.equal(res.status, 302);
  assert.match(res.headers.get("location"), /\/welkom$/);
  const cookie = res.headers.get("set-cookie");
  assert.match(cookie, /HttpOnly/i);
  // dezelfde link werkt geen tweede keer
  const again = await app.request(new URL(link).pathname + new URL(link).search);
  assert.match(again.headers.get("location"), /\/welkom\?fout=/);
  return cookie.match(/jarig_session=([^;]+)/)[1];
}

before(async () => {
  if (!url) return;
  db = createPool(url);
  await db.query("drop schema public cascade; create schema public;");
  await migrate(db);
  await migrate(db); // idempotent
  app = createApp(db);
  tokenA = await login("a@example.com");
  tokenB = await login("b@example.com");
});
after(async () => { if (db) await db.end(); });

test("zonder sessie geen toegang", opts, async () => {
  assert.equal((await call("GET", "/api/contacts", null, null)).status, 401);
  assert.equal((await call("GET", "/api/me", null, "onzin")).status, 401);
});

test("profiel bijwerken en valideren", opts, async () => {
  const r = await call("PATCH", "/api/me", { notify_time: "08:15", reminder_offsets: [7, 0], whatsapp_number: "06 12345678", default_tone: "grappig" });
  assert.equal(r.status, 200);
  assert.equal(r.body.notify_time, "08:15");
  assert.deepEqual(r.body.reminder_offsets, [0, 7]);
  assert.equal(r.body.whatsapp_number, "+31612345678");
  assert.equal(r.body.whatsapp_verified, false);
  assert.equal(r.body.channel_whatsapp, false);
  assert.equal((await call("PATCH", "/api/me", { channel_whatsapp: true })).status, 400);
  assert.equal((await call("PATCH", "/api/me", { notify_time: "08:10" })).status, 400);
  assert.equal((await call("PATCH", "/api/me", { channel_email: false, channel_whatsapp: false })).status, 400);
  assert.equal((await call("PATCH", "/api/me", { timezone: "Mars/Olympus" })).status, 400);
});

test("contacten: toevoegen, bewerken, isolatie tussen gebruikers", opts, async () => {
  const a = await call("POST", "/api/contacts", { name: "Sanne", birth_day: 14, birth_month: 3, birth_year: 1995, relation: "vriend" });
  assert.equal(a.status, 201);
  assert.equal((await call("POST", "/api/contacts", { name: "X", birth_day: 31, birth_month: 4 })).status, 400);
  assert.equal((await call("POST", "/api/contacts", { name: "", birth_day: 1, birth_month: 4 })).status, 400);
  const p = await call("PATCH", `/api/contacts/${a.body.id}`, { notes: "taart", phone: "0612345678" });
  assert.equal(p.body.notes, "taart");
  // gebruiker B ziet en wijzigt niets van A
  assert.equal((await call("GET", "/api/contacts", null, tokenB)).body.length, 0);
  assert.equal((await call("PATCH", `/api/contacts/${a.body.id}`, { notes: "hack" }, tokenB)).status, 404);
  assert.equal((await call("DELETE", `/api/contacts/${a.body.id}`, null, tokenB)).status, 404);
  assert.equal((await call("GET", `/api/contacts/not-a-uuid/suggestion`)).status, 404);
});

test("bulk-import slaat dubbelen over en is ongedaan te maken", opts, async () => {
  const r = await call("POST", "/api/contacts/bulk", { skip_duplicates: true, contacts: [
    { name: "Tom", birth_day: 2, birth_month: 4 },
    { name: "sanne", birth_day: 14, birth_month: 3 },
    { name: "Lisa", birth_day: 29, birth_month: 2 },
    { name: "Lisa", birth_day: 29, birth_month: 2 },
    { name: "Sanne", birth_day: 1, birth_month: 1, allow_duplicate: true },
  ] });
  assert.equal(r.status, 200);
  assert.equal(r.body.added.length, 3);
  assert.equal(r.body.skipped, 2);
  const d = await call("POST", "/api/contacts/bulk-delete", { ids: r.body.added });
  assert.equal(d.body.deleted, 3);
  // zonder skip_duplicates beslist de frontend ("Toch toevoegen")
  const r2 = await call("POST", "/api/contacts/bulk", { contacts: [{ name: "Sanne", birth_day: 14, birth_month: 3 }] });
  assert.equal(r2.body.added.length, 1);
  await call("POST", "/api/contacts/bulk-delete", { ids: r2.body.added });
  assert.equal((await call("POST", "/api/contacts/bulk", { contacts: [{ name: "Fout", birth_day: 30, birth_month: 2 }] })).status, 400);
});

test("suggestie ophalen, vernieuwen en zelf aanpassen", opts, async () => {
  const [c] = (await call("GET", "/api/contacts")).body;
  const s1 = await call("GET", `/api/contacts/${c.id}/suggestion`);
  assert.equal(s1.body.source, "template");
  assert.equal((await call("GET", `/api/contacts/${c.id}/suggestion`)).body.text, s1.body.text); // bewaard
  const u = await call("PUT", `/api/contacts/${c.id}/suggestion`, { text: "Hoi\nSanne!" });
  assert.equal(u.body.text, "Hoi Sanne!");
  assert.equal((await call("GET", `/api/contacts/${c.id}/suggestion`)).body.source, "user");
});

test("export als CSV", opts, async () => {
  const r = await call("GET", "/api/export.csv");
  assert.equal(r.status, 200);
  assert.match(r.body, /^naam,datum,telefoon,relatie,notitie\nSanne,14-03-1995,0612345678,vriend,taart\n/);
});

test("reminders: op tijd, nooit dubbel, 29 feb, van tevoren", opts, async () => {
  await db.query("delete from contacts"); await db.query("delete from reminder_log");
  const me = (await call("GET", "/api/me")).body;
  await call("PATCH", "/api/me", { notify_time: "09:00", reminder_offsets: [0, 7], timezone: "Europe/Amsterdam" });
  await call("POST", "/api/contacts/bulk", { contacts: [
    { name: "Sanne", birth_day: 14, birth_month: 3, birth_year: 1995, phone: "0612345678" },
    { name: "Bram", birth_day: 14, birth_month: 3 },
    { name: "Lisa", birth_day: 29, birth_month: 2 },
    { name: "Tom", birth_day: 21, birth_month: 3, birth_year: 1998 },
    { name: "Gepauzeerd", birth_day: 14, birth_month: 3 },
  ] });
  await db.query("update contacts set reminders_enabled=false where name='Gepauzeerd'");

  // 14 maart 2026 08:45 lokale tijd (07:45 UTC): nog te vroeg
  mails.length = 0;
  assert.equal(await runReminders(db, new Date("2026-03-14T07:45:00Z")), 0);
  // 09:00 lokaal: Sanne + Bram vandaag (1 mail), Tom over een week (1 mail)
  assert.equal(await runReminders(db, new Date("2026-03-14T08:00:00Z")), 3);
  const mine = mails.filter((m) => m.to === me.email);
  assert.equal(mine.length, 2);
  const today = mine.find((m) => m.subject.startsWith("🎂"));
  assert.equal(today.subject, "🎂 Bram en Sanne zijn vandaag jarig");
  assert.match(today.text, /Sanne wordt vandaag 31/);
  assert.match(today.text, /Bram is vandaag jarig/);
  assert.ok(!today.text.includes("Gepauzeerd"));
  const week = mine.find((m) => m.subject.startsWith("📅"));
  assert.match(week.text, /Tom is volgende week zaterdag \(21 maart\) jarig en wordt 28/);
  // nogmaals draaien: niets dubbel
  mails.length = 0;
  assert.equal(await runReminders(db, new Date("2026-03-14T08:05:00Z")), 0);
  assert.equal(mails.length, 0);

  // korte link -> wa.me met tekst, en zonder nummer een kopieerpagina
  const link = today.text.match(/\/r\/[\w-]+/g);
  await db.query("update reminder_links set expires_at = now() + interval '1 day'"); // testdata ligt in het verleden
  const r1 = await app.request(link[1]); // Sanne (alfabetisch na Bram)
  assert.equal(r1.status, 302);
  assert.match(r1.headers.get("location"), /^https:\/\/wa\.me\/31612345678\?text=/);
  const r0 = await app.request(link[0]);
  assert.equal(r0.status, 200);
  assert.match(await r0.text(), /Kopieer/);

  // 29 feb: in 2027 op 28 feb
  mails.length = 0;
  await runReminders(db, new Date("2027-02-28T08:00:00Z"));
  assert.ok(mails.some((m) => m.subject === "🎂 Lisa is vandaag jarig"));
});

test("mislukte mail wordt één keer opnieuw geprobeerd", opts, async () => {
  await db.query("delete from contacts"); await db.query("delete from reminder_log");
  await call("PATCH", "/api/me", { reminder_offsets: [0] });
  await call("POST", "/api/contacts", { name: "Eva", birth_day: 2, birth_month: 8 });
  const sink = globalThis.__jarigMailSink; globalThis.__jarigMailSink = null;
  const prevKey = process.env.RESEND_API_KEY; delete process.env.RESEND_API_KEY; process.env.NODE_ENV = "production";
  await runReminders(db, new Date("2026-08-02T08:00:00Z"));
  process.env.NODE_ENV = "test"; if (prevKey) process.env.RESEND_API_KEY = prevKey;
  globalThis.__jarigMailSink = sink; sink.length = 0;
  let [row] = (await db.query("select status, attempts from reminder_log")).rows;
  assert.equal(row.status, "failed");
  await runReminders(db, new Date("2026-08-02T08:05:00Z")); // te snel
  assert.equal(sink.length, 0);
  await db.query("update reminder_log set sent_at = '2026-08-02T08:00:00Z'");
  await runReminders(db, new Date("2026-08-02T08:10:00Z")); // nog geen 15 min
  assert.equal(sink.length, 0);
  await runReminders(db, new Date("2026-08-02T08:20:00Z")); // na 15 min: tweede poging
  [row] = (await db.query("select status, attempts from reminder_log")).rows;
  assert.equal(row.status, "sent");
  assert.equal(row.attempts, 2);
});

test("iOS: inloggen met 6-cijferige code geeft bearer-token", opts, async () => {
  const email = "ios@example.com";
  mails.length = 0;
  assert.equal((await call("POST", "/api/auth/magic-link", { email, language: "en" }, null)).status, 200);
  const m = mails[0];
  const code = m.subject.match(/(\d{6})$/)[1];
  assert.match(m.subject, /^Your Birthdays sign-in code/);
  assert.match(m.text, new RegExp(code));
  const wrong = code === "000000" ? "111111" : "000000";
  const bad = await call("POST", "/api/auth/verify-code", { email, code: wrong }, null);
  assert.equal(bad.status, 400);
  assert.equal(bad.body.code, "invalid_code");
  const ok = await call("POST", "/api/auth/verify-code", { email: "IOS@example.com ", code: code.slice(0, 3) + " " + code.slice(3) }, null);
  assert.equal(ok.status, 200);
  assert.equal(ok.body.profile.email, email);
  assert.equal(ok.headers.get("set-cookie"), null); // geen cookie voor de app
  const res = await app.request("/api/me", { headers: { Authorization: `Bearer ${ok.body.token}` } });
  assert.equal((await res.json()).email, email);
  // dezelfde code werkt geen tweede keer
  assert.equal((await call("POST", "/api/auth/verify-code", { email, code }, null)).body.code, "code_expired");
});

test("iOS: na 5 foute pogingen is de code ongeldig", opts, async () => {
  const email = "brute@example.com";
  mails.length = 0;
  await call("POST", "/api/auth/magic-link", { email }, null);
  const code = mails[0].subject.match(/(\d{6})$/)[1];
  const wrong = code === "000000" ? "111111" : "000000";
  for (let i = 0; i < 5; i++) assert.equal((await call("POST", "/api/auth/verify-code", { email, code: wrong }, null)).body.code, "invalid_code");
  const r = await call("POST", "/api/auth/verify-code", { email, code }, null);
  assert.equal(r.status, 400);
  assert.equal(r.body.code, "code_expired");
});

test("Engelse toonnamen worden geaccepteerd", opts, async () => {
  assert.equal((await call("PATCH", "/api/me", { default_tone: "funny" })).body.default_tone, "grappig");
  const c = await call("POST", "/api/contacts", { name: "Toon", birth_day: 1, birth_month: 5, tone: "Short" });
  assert.equal(c.body.tone, "luchtig");
  assert.equal((await call("PATCH", "/api/me", { default_tone: "loud" })).status, 400);
  await call("DELETE", `/api/contacts/${c.body.id}`);
  await call("PATCH", "/api/me", { default_tone: "warm" });
});

test("AI-suggestie: gebruikt Claude, valt terug op vaste tekst, respecteert daglimiet", opts, async () => {
  const c = (await call("POST", "/api/contacts", { name: "Julia de Vries", birth_day: 24, birth_month: 12, birth_year: 1998 })).body;
  const seen = [];
  globalThis.__jarigAiStub = async (facts) => { seen.push(facts); return "Happy birthday Julia! 🎉"; };
  process.env.AI_DAILY_LIMIT = "2";
  try {
    const a = await call("POST", `/api/contacts/${c.id}/suggestion`);
    assert.equal(a.body.source, "ai");
    assert.equal(a.body.text, "Happy birthday Julia! 🎉");
    assert.match(seen[0], /First name: Julia\n/);
    assert.ok(!seen[0].includes("Vries")); // alleen voornaam naar de provider
    globalThis.__jarigAiStub = async () => null; // provider faalt
    const b = await call("POST", `/api/contacts/${c.id}/suggestion`);
    assert.equal(b.body.source, "template");
    const l = await call("POST", `/api/contacts/${c.id}/suggestion`); // derde keer vandaag: limiet
    assert.equal(l.body.source, "template");
    assert.equal(l.body.limited, true);
  } finally {
    delete globalThis.__jarigAiStub; delete process.env.AI_DAILY_LIMIT;
    await call("DELETE", `/api/contacts/${c.id}`);
  }
});

test("reminders in het Engels als de gebruiker Engels kiest", opts, async () => {
  await db.query("delete from contacts"); await db.query("delete from reminder_log");
  await call("PATCH", "/api/me", { default_language: "en", reminder_offsets: [0, 1], notify_time: "09:00", timezone: "Europe/Amsterdam" });
  await call("POST", "/api/contacts/bulk", { contacts: [
    { name: "Sophie", birth_day: 18, birth_month: 12, birth_year: 1997 },
    { name: "James", birth_day: 19, birth_month: 12 },
  ] });
  mails.length = 0;
  await runReminders(db, new Date("2026-12-18T08:00:00Z"));
  const subjects = mails.map((m) => m.subject).sort();
  assert.deepEqual(subjects, ["🎂 Sophie turns 29 today", "📅 James's birthday is tomorrow"]);
  const today = mails.find((m) => m.subject.startsWith("🎂"));
  assert.match(today.text, /Send via WhatsApp/);
  assert.match(today.text, /Also this week:\n- James \(tomorrow\)/);
  await call("PATCH", "/api/me", { default_language: "nl" });
});

test("account verwijderen wist alles", opts, async () => {
  assert.equal((await call("DELETE", "/api/me", null, tokenB)).status, 200);
  assert.equal((await call("GET", "/api/me", null, tokenB)).status, 401);
  const logs = await call("GET", "/api/contacts/00000000-0000-0000-0000-000000000000/reminders");
  assert.equal(logs.status, 404);
});
