# Jarig: backend (Railway)

Node-API voor de Jarig-app. De frontend wordt in Lovable ontworpen en praat met deze API.
Draait als één service op Railway, met Railway Postgres. De reminders lopen in hetzelfde proces:
elke 5 minuten kijkt de server bij wie het gekozen tijdstip (in hun eigen tijdzone) bereikt is.
`reminder_log` heeft een unieke sleutel, dus een reminder gaat nooit twee keer.

## Variabelen (Railway → service → Variables)

| Naam | Wat |
|---|---|
| `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` |
| `PUBLIC_URL` | publieke URL van deze API, bv. `https://jarig-api.up.railway.app` |
| `APP_URL` | URL van de frontend (komma-gescheiden voor meerdere), voor CORS en links in mails |
| `RESEND_API_KEY` | **geheim**, zelf invullen. Railway blokkeert SMTP op Hobby, dus mail gaat via Resend |
| `MAIL_FROM` | bv. `Jarig <reminders@jouwdomein.nl>`. Zonder eigen domein: `onboarding@resend.dev` (alleen naar je eigen Resend-adres) |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | optioneel, voor "Doorgaan met Google" |
| `NODE_ENV` | `production` |

## Lokaal draaien en testen

```
cd server && npm install
DATABASE_URL=postgres://... npm start
TEST_DATABASE_URL=postgres://.../leeg_testdb npm test   # let op: test wist het schema van die database
```

## API

Zie [API.md](API.md). Inloggen geeft een sessietoken (`#token=` in de redirect naar `APP_URL/auth`);
de frontend stuurt dat mee als `Authorization: Bearer <token>`.

## Nog te doen (bouwvolgorde uit de spec)

- Stap 4: AI-suggesties (nu vaste teksten per toon en taal als fallback).
- Stap 5: WhatsApp (provider-keuze open: Meta Cloud API of Twilio). Endpoints geven nu 501.
