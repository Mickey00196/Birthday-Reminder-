# Jarig: backend (Railway)

Node-API voor de Jarig-app. De frontend wordt in Lovable ontworpen en praat met deze API.
Draait als één service op Railway, met Railway Postgres. De reminders lopen in hetzelfde proces:
elke 5 minuten kijkt de server bij wie het gekozen tijdstip (in hun eigen tijdzone) bereikt is.
`reminder_log` heeft een unieke sleutel, dus een reminder gaat nooit twee keer.

## Variabelen (Railway → service → Variables)

| Naam | Wat |
|---|---|
| `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` |
| `PUBLIC_URL` | URL waarop de browser de API ziet (de frontend-URL, die proxyt `/api` en `/r`) |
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

Zie [API.md](API.md). Inloggen zet een httpOnly-sessiecookie (`jarig_session`) en stuurt door naar `APP_URL/welkom`.
De frontend-server (repo `verjaardag-in-zicht`) stuurt `/api/*` en `/r/*` door naar deze service via Railway's
privénetwerk, zodat frontend en API voor de browser op hetzelfde domein staan en de cookie first-party is.
Zet daarom `PUBLIC_URL` en `APP_URL` allebei op de URL van de frontend.

## Nog te doen (bouwvolgorde uit de spec)

- Stap 4: AI-suggesties (nu vaste teksten per toon en taal als fallback).
- Stap 5: WhatsApp (provider-keuze open: Meta Cloud API of Twilio). Endpoints geven nu 501.
