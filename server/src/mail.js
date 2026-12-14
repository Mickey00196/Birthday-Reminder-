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
    body: JSON.stringify({ from: process.env.MAIL_FROM || "Jarig <onboarding@resend.dev>", to: [to], subject, html, text }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Resend ${res.status}: ${body.message || "onbekende fout"}`);
  return { id: body.id };
}

const shell = (inner) => `<!doctype html><html><body style="margin:0;background:#FAFAF9;font-family:Inter,-apple-system,Segoe UI,Roboto,sans-serif;color:#111">
<div style="max-width:520px;margin:0 auto;padding:24px">${inner}</div></body></html>`;

const button = (href, label, primary = true) =>
  `<a href="${esc(href)}" style="display:inline-block;padding:10px 16px;border-radius:10px;text-decoration:none;font-weight:600;font-size:14px;${primary ? "background:#FF5A3C;color:#fff" : "background:#fff;color:#111;border:1px solid #ECECEA"}">${esc(label)}</a>`;

export function magicLinkMail(link) {
  return {
    subject: "Je inloglink voor Jarig",
    text: `Klik op deze link om in te loggen bij Jarig (15 minuten geldig):\n${link}\n\nHeb je dit niet aangevraagd? Dan kun je deze mail negeren.`,
    html: shell(`<h1 style="font-size:20px;margin:0 0 16px">Inloggen bij Jarig</h1>
<p style="font-size:16px;color:#6B6B6B">Tik op de knop om in te loggen. De link is 15 minuten geldig.</p>
<p style="margin:24px 0">${button(link, "Inloggen")}</p>
<p style="font-size:14px;color:#6B6B6B">Heb je dit niet aangevraagd? Dan kun je deze mail negeren.</p>`),
  };
}

const initials = (n) => String(n).replace(/,/g, " ").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("");

/**
 * items: [{ name, age, suggestion, sendUrl, when }]  (when = "vandaag" of bv. "volgende week dinsdag (21 maart)")
 * upcoming: [{ name, label }] max 5
 */
export function reminderMail({ offset, items, upcoming, appUrl }) {
  const names = items.map((i) => i.name);
  const who = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} en ${names.at(-1)}`;
  let subject;
  if (offset === 0) subject = items.length === 1 && items[0].age ? `🎂 ${who} wordt vandaag ${items[0].age}` : `🎂 ${who} ${items.length === 1 ? "is" : "zijn"} vandaag jarig`;
  else subject = `📅 ${who} ${items.length === 1 ? "is" : "zijn"} ${offset === 1 ? "morgen" : "volgende week"} jarig`;

  const cards = items.map((i) => `<div style="background:#fff;border:1px solid #ECECEA;border-radius:14px;padding:16px;margin:0 0 12px">
<div style="display:flex;align-items:center;gap:12px">
<div style="width:40px;height:40px;border-radius:20px;background:#FFE4DD;color:#111;font-weight:600;line-height:40px;text-align:center">${esc(initials(i.name))}</div>
<div><div style="font-weight:600;font-size:16px">${esc(i.name)}</div><div style="color:#6B6B6B;font-size:14px">${esc(i.when)}${i.age ? ` · wordt ${i.age}` : ""}</div></div></div>
${offset === 0 ? `<p style="font-size:15px;margin:12px 0">“${esc(i.suggestion)}”</p>
<div>${button(i.sendUrl, "Stuur via WhatsApp")} &nbsp; ${button(`${appUrl}/contact/${i.contactId}`, "Andere tekst", false)}</div>` : `<p style="font-size:15px;margin:12px 0 0;color:#6B6B6B">Nog een cadeautje of kaartje regelen?</p>`}
</div>`).join("");

  const up = upcoming?.length
    ? `<h2 style="font-size:14px;color:#6B6B6B;margin:24px 0 8px;font-weight:600">Deze week nog jarig</h2>
<div style="font-size:14px">${upcoming.slice(0, 5).map((u) => `<div style="padding:4px 0">${esc(u.name)} <span style="color:#6B6B6B">· ${esc(u.label)}</span></div>`).join("")}</div>`
    : "";

  const footer = `<p style="font-size:12px;color:#6B6B6B;margin-top:32px"><a href="${appUrl}/instellingen" style="color:#6B6B6B">Instellingen</a> · <a href="${appUrl}/instellingen#email" style="color:#6B6B6B">Afmelden voor mails</a></p>`;

  const text = items.map((i) => offset === 0
    ? `${i.name}${i.age ? ` wordt vandaag ${i.age}` : " is vandaag jarig"}!\nIdee: "${i.suggestion}"\nStuur via WhatsApp: ${i.sendUrl}`
    : `${i.name} is ${i.when} jarig${i.age ? ` en wordt ${i.age}` : ""}. Nog een cadeautje of kaartje regelen?`).join("\n\n")
    + (upcoming?.length ? `\n\nDeze week nog jarig:\n${upcoming.slice(0, 5).map((u) => `- ${u.name} (${u.label})`).join("\n")}` : "")
    + `\n\nInstellingen: ${appUrl}/instellingen`;

  return { subject, html: shell(cards + up + footer), text };
}
