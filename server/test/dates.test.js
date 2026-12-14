import { test } from "node:test";
import assert from "node:assert/strict";
import { localParts, addDays, birthdayFallsOn, isValidBirthday, normalizePhone, isValidNotifyTime } from "../src/dates.js";
import { templateSuggestion, firstName } from "../src/suggestions.js";

test("lokale tijd volgt zomer- en wintertijd", () => {
  assert.equal(localParts(new Date("2026-07-01T07:00:00Z"), "Europe/Amsterdam").hour, 9);
  assert.equal(localParts(new Date("2026-12-01T08:00:00Z"), "Europe/Amsterdam").hour, 9);
  // nacht van de overgang naar wintertijd (25 okt 2026, 03:00 -> 02:00)
  assert.equal(localParts(new Date("2026-10-25T08:00:00Z"), "Europe/Amsterdam").hour, 9);
  assert.equal(localParts(new Date("2026-12-31T23:30:00Z"), "Europe/Amsterdam").date, "2027-01-01");
});

test("dagen optellen over maand- en jaargrens", () => {
  assert.equal(addDays("2026-12-28", 7).date, "2027-01-04");
  assert.equal(addDays("2028-02-28", 1).date, "2028-02-29");
});

test("29 februari valt in niet-schrikkeljaren op 28 februari", () => {
  assert.ok(birthdayFallsOn(29, 2, { year: 2027, month: 2, day: 28 }));
  assert.ok(!birthdayFallsOn(29, 2, { year: 2028, month: 2, day: 28 }));
  assert.ok(birthdayFallsOn(29, 2, { year: 2028, month: 2, day: 29 }));
});

test("datumvalidatie", () => {
  assert.ok(isValidBirthday(29, 2, null));
  assert.ok(!isValidBirthday(29, 2, 2023));
  assert.ok(!isValidBirthday(31, 4, null));
  assert.ok(!isValidBirthday(1, 1, 1800));
});

test("telefoonnummers", () => {
  assert.equal(normalizePhone("06-12345678"), "31612345678");
  assert.equal(normalizePhone("+31 6 1234 5678"), "31612345678");
  assert.equal(normalizePhone("0032 470 12 34 56"), "32470123456");
  assert.equal(normalizePhone("123"), null);
});

test("tijdstip in stappen van 15 minuten", () => {
  assert.ok(isValidNotifyTime("09:00"));
  assert.ok(isValidNotifyTime("23:45"));
  assert.ok(!isValidNotifyTime("09:10"));
  assert.ok(!isValidNotifyTime("24:00"));
});

test("suggestietekst: voornaam, één regel, kroonjaar", () => {
  assert.equal(firstName("Vries, Anna de"), "Anna");
  assert.equal(firstName("Joris de Vries"), "Joris");
  for (const tone of ["warm", "luchtig", "grappig"]) for (const language of ["nl", "en"]) for (let i = 0; i < 20; i++) {
    const t = templateSuggestion({ name: "Sanne Jansen", relation: "vriend", age: 31, tone, language }, () => i / 20);
    assert.ok(t.includes("Sanne") && !t.includes("Jansen") && !t.includes("\n") && t.length <= 260, t);
    assert.ok(!/\{|\}/.test(t), t);
  }
  assert.match(templateSuggestion({ name: "Tom", age: 30, tone: "warm", language: "nl" }, () => 0), /30/);
});
