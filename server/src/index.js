import { serve } from "@hono/node-server";
import { createPool, migrate } from "./db.js";
import { createApp } from "./app.js";
import { runReminders } from "./reminders.js";

const db = createPool();
await migrate(db);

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
