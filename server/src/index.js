import { serve } from "@hono/node-server";
import { createPool, migrate } from "./db.js";
import { createApp } from "./app.js";
import crypto from "node:crypto";
import { runReminders, publicUrl } from "./reminders.js";

const db = createPool();
await migrate(db);

// Eenmalige inloglink zonder e-mail (bv. zolang Resend nog niet is ingesteld):
// zet BOOTSTRAP_LOGIN_EMAIL, lees de link uit de deploy-logs en haal de variabele daarna weer weg.
if (process.env.BOOTSTRAP_LOGIN_EMAIL) {
  const email = process.env.BOOTSTRAP_LOGIN_EMAIL.trim().toLowerCase();
  const t = crypto.randomBytes(32).toString("base64url");
  await db.query("insert into magic_links (token_hash,email,expires_at) values ($1,$2,now() + interval '24 hours')",
    [crypto.createHash("sha256").update(t).digest("hex"), email]);
  console.log(`[bootstrap] Eenmalige inloglink (24 uur geldig): ${publicUrl()}/api/auth/callback?token=${t}`);
}

const app = createApp(db);
const port = Number(process.env.PORT || 3000);
serve({ fetch: app.fetch, port }, () => console.log(`Jarig-API luistert op poort ${port}`));

// Reminders: elke 5 minuten kijken wie er aan de beurt is. reminder_log voorkomt dubbele berichten.
let running = false;
async function tick() {
  if (running) return; running = true;
  try { const n = await runReminders(db); if (n) console.log(`[reminders] ${n} verstuurd`); }
  catch (e) { console.error("[reminders]", e); }
  finally { running = false; }
}
if (process.env.DISABLE_SCHEDULER !== "1") { setTimeout(tick, 10_000); setInterval(tick, 5 * 60_000); }

for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, async () => { await db.end().catch(() => {}); process.exit(0); });
