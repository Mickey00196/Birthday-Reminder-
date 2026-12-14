# Verjaardagsherinnering 🎂

Elke ochtend (rond 08:00 Nederlandse tijd) kijkt dit script wie er vandaag jarig is.
Voor elke jarige krijg je:

1. **Een WhatsApp-bericht** op je eigen telefoon, met een voorgesteld felicitatieberichtje.
   Staat het telefoonnummer van je vriend in de lijst, dan zit er een link bij die WhatsApp
   opent met het bericht al ingevuld: één tik en versturen.
2. **Een e-mail** naar jezelf als backup, met dezelfde info.

Het draait gratis op GitHub Actions; je hoeft zelf geen computer aan te laten staan.

## Vrienden toevoegen

Open `friends.csv` op GitHub, klik op het potloodje (✏️) en voeg per vriend een regel toe:

```
naam,verjaardag,telefoon,notitie
Anna de Vries,14-12-1995,0612345678,collega
Bram,03-07,,
```

- `verjaardag`: `DD-MM-JJJJ` (dan staat de leeftijd in het bericht) of alleen `DD-MM`.
- `telefoon` en `notitie` mag je leeg laten.
- Klik op **Commit changes** en klaar.

> ⚠️ **Privacy:** deze repository is nu **openbaar**, dus iedereen kan `friends.csv` lezen.
> Kies één van deze twee:
> - **Aanrader:** maak de repo privé (Settings → General → helemaal onderaan *Change repository visibility* → *Make private*).
>   Daarna kun je gewoon `friends.csv` bewerken.
> - Of laat de repo openbaar, laat `friends.csv` leeg en zet je lijst in een secret met de naam
>   `FRIENDS_CSV` (zelfde inhoud als het bestand). Het secret gaat dan voor op het bestand.

## Eenmalige setup (± 10 minuten)

Alle wachtwoorden en sleutels gaan in **GitHub Secrets**, nooit in een bestand of in een chat.
Je vindt ze bij: repo → **Settings** → **Secrets and variables** → **Actions** → **New repository secret**.

### 1. WhatsApp via CallMeBot (gratis)

1. Ga naar [callmebot.com](https://www.callmebot.com/blog/free-api-whatsapp-messages/) en zoek
   het telefoonnummer van de CallMeBot-bot op (dat nummer verandert soms, dus pak het van de site).
2. Sla dat nummer op in je contacten en stuur er via WhatsApp het bericht
   `I allow callmebot to send me messages` naartoe.
3. Je krijgt een bericht terug met je persoonlijke **API-key**.
4. Maak twee secrets aan:
   - `CALLMEBOT_PHONE` → je eigen nummer met landcode, bv. `+31612345678`
   - `CALLMEBOT_APIKEY` → de key die je kreeg

### 2. E-mail via Gmail

1. Zet **tweestapsverificatie** aan op je Google-account (nodig voor app-wachtwoorden).
2. Ga naar [myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords),
   maak een app-wachtwoord aan (naam bv. "Verjaardagen") en kopieer de 16 tekens.
3. Maak de secrets aan:
   - `GMAIL_ADDRESS` → je Gmail-adres
   - `GMAIL_APP_PASSWORD` → het app-wachtwoord (zonder spaties)
   - `EMAIL_TO` (optioneel) → als de mail naar een ander adres moet dan je Gmail

### 3. Testen

1. Ga naar het tabblad **Actions** → **Dagelijkse verjaardagscheck** → **Run workflow**.
2. Vul bij datum de verjaardag van iemand uit je lijst in (bv. `2026-12-14`).
3. Laat *Droogtest* aangevinkt: je ziet in het logboek wat er verstuurd zou worden.
4. Werkt dat? Doe het nog een keer **zonder** droogtest en check je WhatsApp en mail.

Daarna draait het vanzelf elke ochtend.

## Goed om te weten

- Wie op **29 februari** jarig is, krijgt in niet-schrikkeljaren een herinnering op 28 februari.
- Het felicitatievoorstel wisselt per jaar, en noemt de leeftijd als je het geboortejaar invult.
  Je kunt de teksten aanpassen in `birthday_reminder.py` (`TEMPLATES`).
- GitHub zet geplande workflows uit als er 60 dagen niets aan een **openbare** repo verandert.
  Je krijgt dan een mail van GitHub; één klik op *Enable workflow* zet het weer aan.
- Lokaal testen: `DRY_RUN=1 TODAY=2026-12-14 python birthday_reminder.py`
  en `python -m unittest discover -s tests`.
