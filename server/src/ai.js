// AI-felicitatieteksten via de Claude API. Alleen actief als ANTHROPIC_API_KEY op de server staat;
// de sleutel blijft server-side en komt nooit in de app. Bij elke fout, weigering of limiet valt de
// aanroeper terug op de vaste teksten uit suggestions.js, zodat een reminder nooit wegblijft.
//
// Privacy: we sturen alleen voornaam, relatie, leeftijd (als bekend), toon en taal. Geen notities,
// telefoonnummers, e-mailadressen of foto's.
import Anthropic from "@anthropic-ai/sdk";

export const AI_DAILY_LIMIT = () => Number(process.env.AI_DAILY_LIMIT || 20); // per gebruiker per dag (bèta, geen betaalmuur)
const MODEL = () => process.env.ANTHROPIC_MODEL || "claude-opus-5-5";

const TONE_EN = { luchtig: "short and light (one or two sentences)", warm: "personal and warm", grappig: "funny, playful" };
const REL_EN = { vriend: "friend", familie: "family member", collega: "colleague", anders: "acquaintance" };

const SYSTEM = `You write one birthday message that the user will review, edit and send themselves to someone they know.
Rules:
- Output only the message text: one paragraph, at most 240 characters, at most 2 emoji, no quotes around it, no hashtags.
- Write in the requested language. Dutch means natural, informal Dutch ("je", not "u").
- Use only the facts given (first name, relationship, age if given). Never invent shared memories, plans, places, gifts or details about the relationship.
- No clichés like "another trip around the sun". No mention of AI.`;

let client;
const getClient = () => (client ??= new Anthropic({ timeout: 20_000, maxRetries: 1 }));

export const aiEnabled = () => !!process.env.ANTHROPIC_API_KEY || !!globalThis.__jarigAiStub;

/** Telt een AI-aanroep voor deze gebruiker. Geeft false als de daglimiet bereikt is. */
export async function takeAiQuota(db, userId) {
  const { rows } = await db.query(
    `insert into ai_usage (user_id, day, count) values ($1, current_date, 1)
     on conflict (user_id, day) do update set count = ai_usage.count + 1
     where ai_usage.count < $2
     returning count`, [userId, AI_DAILY_LIMIT()]);
  return rows.length > 0;
}

/** Geeft een tekst of null (dan gebruikt de aanroeper de vaste tekst). Gooit nooit. */
export async function aiSuggestion({ firstName, relation, age, tone, language }) {
  const facts = [
    `Language: ${language === "en" ? "English" : "Dutch"}`,
    `Tone: ${TONE_EN[tone] || TONE_EN.warm}`,
    `First name: ${firstName}`,
    `Relationship to the user: ${REL_EN[relation] || REL_EN.vriend}`,
    age ? `Age they are turning: ${age}` : "Age: unknown (do not mention an age)",
  ].join("\n");
  try {
    if (globalThis.__jarigAiStub) return clean(await globalThis.__jarigAiStub(facts));
    const res = await getClient().beta.messages.create({
      model: MODEL(),
      max_tokens: 1024,
      output_config: { effort: "low" },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: SYSTEM,
      messages: [{ role: "user", content: facts }],
    });
    if (res.stop_reason !== "end_turn") return null; // refusal, max_tokens, ...
    return clean(res.content.filter((b) => b.type === "text").map((b) => b.text).join(" "));
  } catch (e) {
    console.error("[ai] suggestie mislukt:", e?.status ?? "", e?.message);
    return null;
  }
}

function clean(text) {
  const t = String(text || "").replace(/^["“]|["”]$/g, "").replace(/\s*\n+\s*/g, " ").trim();
  if (!t || t.length > 300) return null;
  return t;
}
