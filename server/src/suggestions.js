import { aiEnabled, aiSuggestion, takeAiQuota } from "./ai.js";

// Felicitatieteksten. Met ANTHROPIC_API_KEY schrijft Claude ze (ai.js); deze vaste teksten blijven de fallback,
// zodat een reminder nooit wegblijft omdat een suggestie mislukt.
// Regels: één alinea, max ±250 tekens, hooguit 2 emoji, geen clichés.

const ROUND = new Set([18, 21, 25, 30, 40, 50, 60, 65, 70, 75, 80, 90, 100]);

const T = {
  nl: {
    warm: [
      "Gefeliciteerd {naam}! Ik hoop dat je een topdag hebt met mensen om je heen die je blij maken. Snel een keer bijkletsen? 🎂",
      "Hé {naam}, van harte gefeliciteerd! Fijn dat je er bent, geniet vandaag extra van alles wat je leuk vindt.",
      "Gefeliciteerd met je verjaardag {naam}! Ik denk aan je vandaag en hoop dat het een mooie dag wordt. 🥳",
      "Lieve {naam}, gefeliciteerd! Op een jaar vol goeie dingen, en hopelijk zien we elkaar snel.",
      "Van harte {naam}! Ik hoop dat je vandaag lekker verwend wordt. Drankje doen om het te vieren? 🥂",
      "Gefeliciteerd {naam}! Dank je dat je zo'n goeie {relatie} bent. Maak er een mooie dag van.",
      "Hoi {naam}, gefeliciteerd! Ik hoop dat je nieuwe levensjaar net zo leuk wordt als jij.",
      "Een hele fijne verjaardag {naam}! Geniet ervan en laat je goed in het zonnetje zetten. ☀️",
    ],
    luchtig: [
      "Gefeliciteerd {naam}! Topdag gewenst 🎉",
      "Hé {naam}, gefeliciteerd! Taart is vandaag gewoon ontbijt. 🍰",
      "Van harte {naam}! Maak er een mooie dag van.",
      "Gefeliciteerd {naam}! Snel een biertje erop? 🍻",
      "Happy birthday {naam}! Geniet ervan vandaag.",
      "Gefeliciteerd {naam}, fijne dag! 🎂",
      "Hoera {naam}, je bent jarig! Veel plezier vandaag.",
      "Gefeliciteerd {naam}! Laat je lekker verwennen.",
    ],
    grappig: [
      "Gefeliciteerd {naam}! Je bent niet ouder, je bent gewoon een upgrade. 🎂",
      "Hé {naam}, gefeliciteerd! Volgens mijn berekeningen ben je nog steeds jonger dan je oudste grap.",
      "Van harte {naam}! Vandaag mag alles, morgen ook nog wel een beetje. 🥳",
      "Gefeliciteerd {naam}! Ik heb geen cadeau, maar wel dit appje. Bijna hetzelfde.",
      "Gefeliciteerd {naam}! Kaarsjes uitblazen telt als cardio, dus doe rustig aan. 🕯️",
      "Hoi {naam}, gefeliciteerd! Weer een jaartje wijzer, zeggen ze. We gaan het zien.",
      "Gefeliciteerd {naam}! Ik heb je verjaardag onthouden, dus ik ben officieel een goeie {relatie}.",
      "Van harte {naam}! De taart heeft gebeld: hij verwacht je. 🍰",
    ],
  },
  en: {
    warm: [
      "Happy birthday {naam}! I hope you have a wonderful day with people who make you happy. Let's catch up soon? 🎂",
      "Hey {naam}, happy birthday! So glad to have you around, enjoy every bit of today.",
      "Happy birthday {naam}! Thinking of you today and hoping it's a lovely one. 🥳",
      "Dear {naam}, happy birthday! Here's to a year full of good things, hope to see you soon.",
      "Happy birthday {naam}! Hope you get properly spoiled today. Drinks to celebrate? 🥂",
      "Happy birthday {naam}! Thanks for being such a great {relatie}. Have a beautiful day.",
    ],
    luchtig: [
      "Happy birthday {naam}! Have a great day 🎉",
      "Hey {naam}, happy birthday! Cake counts as breakfast today. 🍰",
      "Happy birthday {naam}! Enjoy your day.",
      "Happy birthday {naam}! Beers soon? 🍻",
      "Happy birthday {naam}, have fun today! 🎂",
      "Hooray {naam}, it's your birthday! Enjoy.",
    ],
    grappig: [
      "Happy birthday {naam}! You're not older, you're an upgrade. 🎂",
      "Happy birthday {naam}! No gift from me, but this message is almost the same thing.",
      "Happy birthday {naam}! Blowing out candles counts as cardio, so pace yourself. 🕯️",
      "Hey {naam}, happy birthday! A year wiser, they say. We'll see.",
      "Happy birthday {naam}! The cake called, it's expecting you. 🍰",
      "Happy birthday {naam}! I remembered, so I'm officially a great {relatie}.",
    ],
  },
};

const ROUND_NL = (n) => [
  `Gefeliciteerd met je ${n}e {naam}! Een mooi rond getal, dat verdient een feestje. 🎉`,
  `{naam}, ${n}! Gefeliciteerd met dit kroonjaar, maak er iets moois van. 🥳`,
];
const ROUND_EN = (n) => [
  `Happy ${n}th birthday {naam}! A nice round number, that deserves a party. 🎉`,
  `{naam}, ${n}! Happy birthday on this milestone, make it a good one. 🥳`,
];

const REL = {
  nl: { vriend: "vriend", familie: "familie", collega: "collega", anders: "vriend" },
  en: { vriend: "friend", familie: "family member", collega: "colleague", anders: "friend" },
};

export const firstName = (name) => {
  const n = String(name).trim();
  if (n.includes(",")) return n.split(",")[1].trim().split(/\s+/)[0] || n; // "Vries, Anna de"
  return n.split(/\s+/)[0];
};

/** Kiest een vaste tekst. `rand` is injecteerbaar voor tests. */
export function templateSuggestion({ name, relation, age, tone, language }, rand = Math.random) {
  const lang = language === "en" ? "en" : "nl";
  const t = ["warm", "luchtig", "grappig"].includes(tone) ? tone : "warm";
  let pool = T[lang][t];
  if (age && ROUND.has(age) && rand() < 0.7) pool = lang === "en" ? ROUND_EN(age) : ROUND_NL(age);
  const pick = pool[Math.floor(rand() * pool.length)];
  return pick
    .replaceAll("{naam}", firstName(name))
    .replaceAll("{relatie}", REL[lang][relation] || REL[lang].vriend)
    .replace(/\s*\n+\s*/g, " ")
    .slice(0, 260);
}

/** Haalt de suggestie voor dit contact en jaar op, of maakt en bewaart hem (AI als dat kan, anders vaste tekst). */
export async function getOrCreateSuggestion(db, contact, profile, year, { force = false } = {}) {
  if (!force) {
    const { rows } = await db.query("select text, source from suggestions where contact_id=$1 and year=$2", [contact.id, year]);
    if (rows[0]) return rows[0];
  }
  const input = {
    name: contact.name,
    relation: contact.relation,
    age: contact.birth_year ? year - contact.birth_year : null,
    tone: contact.tone || profile.default_tone,
    language: contact.language || profile.default_language,
  };
  let text = null, source = "template", limited = false;
  if (aiEnabled() && profile.id) {
    if (await takeAiQuota(db, profile.id)) {
      text = await aiSuggestion({ firstName: firstName(input.name), relation: input.relation, age: input.age, tone: input.tone, language: input.language === "en" ? "en" : "nl" });
      if (text) source = "ai";
    } else limited = true;
  }
  if (!text) text = templateSuggestion(input);
  await db.query(
    `insert into suggestions (contact_id, year, text, source) values ($1,$2,$3,$4)
     on conflict (contact_id, year) do update set text=excluded.text, source=excluded.source`,
    [contact.id, year, text, source],
  );
  return limited ? { text, source, limited: true } : { text, source };
}
