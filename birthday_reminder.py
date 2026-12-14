#!/usr/bin/env python3
"""Dagelijkse verjaardagscheck.

Leest de vriendenlijst, kijkt wie er vandaag jarig is (Nederlandse tijd) en stuurt
voor elke jarige:
  1. een WhatsApp-bericht naar jezelf (via CallMeBot) met een voorgestelde felicitatie,
  2. een e-mail naar jezelf (via Gmail SMTP) als backup.

Alleen de Python-standaardbibliotheek wordt gebruikt.

Instellingen via omgevingsvariabelen (in GitHub: Settings > Secrets and variables > Actions):
  CALLMEBOT_PHONE      jouw eigen WhatsApp-nummer, bv. +31612345678
  CALLMEBOT_APIKEY     de API-key die CallMeBot je stuurde
  GMAIL_ADDRESS        het Gmail-adres waarmee gemaild wordt
  GMAIL_APP_PASSWORD   een Gmail app-wachtwoord (niet je gewone wachtwoord)
  EMAIL_TO             (optioneel) ontvanger van de mail, standaard GMAIL_ADDRESS
  FRIENDS_CSV          (optioneel) de hele vriendenlijst als CSV-tekst; heeft voorrang op friends.csv
  DRY_RUN              (optioneel) "1" = niets versturen, alleen tonen wat er verstuurd zou worden
  TODAY                (optioneel) datum forceren als JJJJ-MM-DD, handig om te testen
"""

from __future__ import annotations

import csv
import io
import os
import re
import smtplib
import sys
import urllib.parse
import urllib.request
from dataclasses import dataclass
from datetime import date, datetime
from email.message import EmailMessage
from pathlib import Path
from zoneinfo import ZoneInfo

TIMEZONE = ZoneInfo("Europe/Amsterdam")
FRIENDS_FILE = Path(__file__).with_name("friends.csv")


@dataclass
class Friend:
    name: str
    day: int
    month: int
    year: int | None = None
    phone: str = ""
    note: str = ""


# --------------------------------------------------------------------------- lijst inlezen

def parse_birthday(value: str) -> tuple[int, int, int | None]:
    """Accepteert DD-MM-JJJJ, DD-MM, DD/MM/JJJJ of JJJJ-MM-DD."""
    value = value.strip()
    m = re.fullmatch(r"(\d{4})-(\d{1,2})-(\d{1,2})", value)
    if m:
        year, month, day = (int(x) for x in m.groups())
    else:
        m = re.fullmatch(r"(\d{1,2})[-/.](\d{1,2})(?:[-/.](\d{4}))?", value)
        if not m:
            raise ValueError(f"onbekend datumformaat: {value!r} (gebruik DD-MM-JJJJ of DD-MM)")
        day, month = int(m.group(1)), int(m.group(2))
        year = int(m.group(3)) if m.group(3) else None
    # controleer of de dag bestaat (29-02 mag, met schrikkeljaar als referentie)
    date(year or 2000, month, day)
    return day, month, year


def load_friends(text: str) -> list[Friend]:
    friends: list[Friend] = []
    lines = [l for l in text.splitlines() if l.strip() and not l.lstrip().startswith("#")]
    reader = csv.DictReader(lines)
    for i, row in enumerate(reader, start=2):
        row = {(k or "").strip().lower(): (v or "").strip() for k, v in row.items()}
        name = row.get("naam", "")
        if not name:
            continue
        try:
            day, month, year = parse_birthday(row.get("verjaardag", ""))
        except ValueError as e:
            print(f"Regel {i} ({name}) overgeslagen: {e}", file=sys.stderr)
            continue
        friends.append(Friend(name, day, month, year, row.get("telefoon", ""), row.get("notitie", "")))
    return friends


def read_friends_source() -> str:
    env = os.environ.get("FRIENDS_CSV", "").strip()
    if env:
        return env
    return FRIENDS_FILE.read_text(encoding="utf-8")


# --------------------------------------------------------------------------- wie is er jarig

def is_birthday(friend: Friend, today: date) -> bool:
    if (friend.month, friend.day) == (today.month, today.day):
        return True
    # 29 februari-jarigen vieren het in niet-schrikkeljaren op 28 februari
    if (friend.month, friend.day) == (2, 29) and (today.month, today.day) == (2, 28):
        try:
            date(today.year, 2, 29)
        except ValueError:
            return True
    return False


def birthdays_today(friends: list[Friend], today: date) -> list[Friend]:
    return [f for f in friends if is_birthday(f, today)]


def age_on(friend: Friend, today: date) -> int | None:
    return today.year - friend.year if friend.year else None


# --------------------------------------------------------------------------- berichten

TEMPLATES = [
    "Gefeliciteerd {naam}! 🎉 Een hele fijne verjaardag gewenst, geniet van je dag!",
    "Hé {naam}, van harte gefeliciteerd! 🥳 Ik hoop dat je een topdag hebt.",
    "Hoera, {naam} is jarig! 🎂 Gefeliciteerd en maak er een mooi feestje van!",
    "Gefeliciteerd {naam}! 🎈 Op een gezond, gelukkig en gezellig nieuw jaar!",
    "Happy birthday {naam}! 🎉 Laat je lekker verwennen vandaag.",
]
TEMPLATES_WITH_AGE = [
    "Gefeliciteerd met je {leeftijd}e verjaardag, {naam}! 🎉 Geniet ervan!",
    "Hoera, {naam} wordt {leeftijd}! 🥳 Van harte gefeliciteerd en een fantastische dag gewenst.",
    "{leeftijd} jaar alweer, {naam}! 🎂 Gefeliciteerd en op naar een mooi nieuw levensjaar!",
]


def suggest_message(friend: Friend, today: date) -> str:
    first_name = friend.name.split()[0].rstrip(",")
    age = age_on(friend, today)
    pool = TEMPLATES_WITH_AGE + TEMPLATES if age else TEMPLATES
    # vast per persoon per jaar, maar elk jaar anders
    index = (sum(map(ord, friend.name)) + today.year) % len(pool)
    return pool[index].format(naam=first_name, leeftijd=age)


def whatsapp_link(phone: str, text: str) -> str:
    """Link die WhatsApp opent met het bericht al ingevuld voor de jarige."""
    digits = re.sub(r"\D", "", phone)
    if digits.startswith("00"):
        digits = digits[2:]
    elif digits.startswith("06"):  # Nederlands mobiel nummer zonder landcode
        digits = "31" + digits[1:]
    return f"https://wa.me/{digits}?text={urllib.parse.quote(text)}"


def describe(friend: Friend, today: date) -> str:
    age = age_on(friend, today)
    return f"{friend.name} wordt vandaag {age}" if age else f"{friend.name} is vandaag jarig"


def build_whatsapp_text(friend: Friend, today: date) -> str:
    suggestion = suggest_message(friend, today)
    parts = [f"🎂 Herinnering: {describe(friend, today)}!"]
    if friend.note:
        parts.append(f"Notitie: {friend.note}")
    parts.append(f"\nVoorstel voor een berichtje:\n{suggestion}")
    if friend.phone:
        parts.append(f"\nDirect versturen: {whatsapp_link(friend.phone, suggestion)}")
    return "\n".join(parts)


def build_email(friend: Friend, today: date, sender: str, recipient: str) -> EmailMessage:
    suggestion = suggest_message(friend, today)
    msg = EmailMessage()
    msg["Subject"] = f"🎂 {describe(friend, today)}"
    msg["From"] = sender
    msg["To"] = recipient
    body = [
        "Hoi,",
        "",
        f"Even een seintje: {describe(friend, today)} ({today:%d-%m-%Y}).",
    ]
    if friend.note:
        body.append(f"Notitie: {friend.note}")
    body += ["", "Voorstel voor een felicitatie:", f"  {suggestion}"]
    if friend.phone:
        body += ["", f"Via WhatsApp versturen: {whatsapp_link(friend.phone, suggestion)}"]
    body += ["", "Groetjes,", "Je verjaardagsherinnering"]
    msg.set_content("\n".join(body))
    return msg


# --------------------------------------------------------------------------- versturen

def send_whatsapp(text: str) -> None:
    phone = os.environ["CALLMEBOT_PHONE"]
    apikey = os.environ["CALLMEBOT_APIKEY"]
    query = urllib.parse.urlencode({"phone": phone, "text": text, "apikey": apikey})
    url = f"https://api.callmebot.com/whatsapp.php?{query}"
    with urllib.request.urlopen(url, timeout=60) as resp:
        body = resp.read().decode("utf-8", "replace")
        if resp.status != 200 or "error" in body.lower():
            raise RuntimeError(f"CallMeBot gaf een fout (status {resp.status}): {body[:300]}")


def send_email(msg: EmailMessage) -> None:
    with smtplib.SMTP_SSL("smtp.gmail.com", 465, timeout=60) as smtp:
        smtp.login(os.environ["GMAIL_ADDRESS"], os.environ["GMAIL_APP_PASSWORD"])
        smtp.send_message(msg)


# --------------------------------------------------------------------------- hoofdprogramma

def get_today() -> date:
    forced = os.environ.get("TODAY", "").strip()
    if forced:
        return date.fromisoformat(forced)
    return datetime.now(TIMEZONE).date()


def main() -> int:
    today = get_today()
    dry_run = os.environ.get("DRY_RUN", "").strip().lower() in {"1", "true", "yes", "ja"}
    friends = load_friends(read_friends_source())
    jarigen = birthdays_today(friends, today)

    print(f"{today:%d-%m-%Y}: {len(friends)} vrienden in de lijst, {len(jarigen)} jarig.")
    if not jarigen:
        return 0

    sender = os.environ.get("GMAIL_ADDRESS", "")
    recipient = os.environ.get("EMAIL_TO", "").strip() or sender
    failures = 0

    for friend in jarigen:
        wa_text = build_whatsapp_text(friend, today)
        mail = build_email(friend, today, sender, recipient)
        if dry_run:
            print("---- WhatsApp (droogtest) ----\n" + wa_text)
            print(f"---- E-mail (droogtest) ----\nAan: {recipient}\nOnderwerp: {mail['Subject']}\n\n{mail.get_content()}")
            continue
        try:
            send_whatsapp(wa_text)
            print(f"WhatsApp verstuurd voor {friend.name}.")
        except Exception as e:  # e-mail moet ook doorgaan als WhatsApp faalt
            failures += 1
            print(f"WhatsApp mislukt voor {friend.name}: {e}", file=sys.stderr)
        try:
            send_email(mail)
            print(f"E-mail verstuurd voor {friend.name}.")
        except Exception as e:
            failures += 1
            print(f"E-mail mislukt voor {friend.name}: {e}", file=sys.stderr)

    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
