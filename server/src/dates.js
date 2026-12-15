// Datum- en tijdzonehulpjes. Alles via IANA-tijdzones (Intl), nooit via vaste UTC-offsets.

export const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

/** Lokale datum en tijd van `now` in tijdzone `tz`. */
export function localParts(now, tz) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).formatToParts(now).map((p) => [p.type, p.value]),
  );
  return {
    year: +parts.year, month: +parts.month, day: +parts.day,
    hour: +parts.hour, minute: +parts.minute,
    date: `${parts.year}-${parts.month}-${parts.day}`,
  };
}

export function isValidTimezone(tz) {
  try { new Intl.DateTimeFormat("en", { timeZone: tz }); return true; } catch { return false; }
}

/** Telt dagen op bij een ISO-datum (YYYY-MM-DD) en geeft {year,month,day,date}. */
export function addDays(isoDate, n) {
  const d = new Date(isoDate + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  const date = d.toISOString().slice(0, 10);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), date };
}

/** Valt de verjaardag (dag, maand) op deze doeldatum? 29 feb valt in niet-schrikkeljaren op 28 feb. */
export function birthdayFallsOn(birthDay, birthMonth, target) {
  if (birthMonth === target.month && birthDay === target.day) return true;
  return birthMonth === 2 && birthDay === 29 && target.month === 2 && target.day === 28 && !isLeap(target.year);
}

/** SQL-conditie-parameters om jarigen op een doeldatum op te halen. */
export function birthdaySqlParams(target) {
  const leapFallback = target.month === 2 && target.day === 28 && !isLeap(target.year);
  return { month: target.month, day: target.day, leapFallback };
}

export const ageOn = (birthYear, targetYear) => (birthYear ? targetYear - birthYear : null);

/** "HH:MM" -> minuten sinds middernacht. */
export const minutesOf = (hhmm) => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };

export function isValidNotifyTime(s) {
  const m = /^(\d{2}):(\d{2})$/.exec(s || "");
  return !!m && +m[1] < 24 && [0, 15, 30, 45].includes(+m[2]);
}

/** Valide dag/maand(/jaar)? */
export function isValidBirthday(day, month, year) {
  if (!Number.isInteger(day) || !Number.isInteger(month)) return false;
  if (year != null && (!Number.isInteger(year) || year < 1900 || year > 2100)) return false;
  const d = new Date(Date.UTC(year ?? 2000, month - 1, day));
  return d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

/** Telefoonnummer naar cijfers in internationaal formaat zonder +, voor wa.me. NL-nummers 06… -> 316…. */
export function normalizePhone(raw) {
  if (!raw) return null;
  let s = String(raw).replace(/[^\d+]/g, "");
  if (s.startsWith("+")) s = s.slice(1);
  else if (s.startsWith("00")) s = s.slice(2);
  else if (s.startsWith("0")) s = "31" + s.slice(1);
  return s.length >= 8 ? s : null;
}

const MONTHS_NL = ["januari","februari","maart","april","mei","juni","juli","augustus","september","oktober","november","december"];
const DAYS_NL = ["zondag","maandag","dinsdag","woensdag","donderdag","vrijdag","zaterdag"];
export const formatDateNl = (t) => `${t.day} ${MONTHS_NL[t.month - 1]}`;
export const weekdayNl = (iso) => DAYS_NL[new Date(iso + "T00:00:00Z").getUTCDay()];

const MONTHS_EN = ["January","February","March","April","May","June","July","August","September","October","November","December"];
const DAYS_EN = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
export const formatDateEn = (t) => `${MONTHS_EN[t.month - 1]} ${t.day}`;
export const weekdayEn = (iso) => DAYS_EN[new Date(iso + "T00:00:00Z").getUTCDay()];
