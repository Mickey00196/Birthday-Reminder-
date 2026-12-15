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
| `ANTHROPIC_API_KEY` | **geheim**, optioneel. Zet AI-suggesties aan (Claude). Zonder sleutel: vaste teksten |
| `ANTHROPIC_MODEL` | optioneel, standaard `claude-opus-5-5`. Bv. `claude-haiku-5-5` voor lagere kosten |
| `AI_DAILY_LIMIT` | optioneel, standaard `20` AI-suggesties per gebruiker per dag (daarna vaste tekst) |
| `NODE_ENV` | `production` |

Een voorbeeld met alleen placeholders staat in [`.env.example`](.env.example).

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

- WhatsApp via Meta WhatsApp Cloud API (keuze Mick, 2026-12-15). Endpoints geven nu nog 501.

## iOS-app (Birthdays)

De native app logt in zonder cookie: `POST /api/auth/magic-link {email, language:"en"}` stuurt een mail met
link én 6-cijferige code, `POST /api/auth/verify-code {email, code}` geeft `{token, profile}`. Bewaar het token in
de Keychain en stuur het mee als `Authorization: Bearer <token>`. Fouten hebben naast `error` een vaste `code`
(bv. `invalid_code`, `code_expired`, `rate_limited`) zodat de app eigen Engelse teksten kan tonen.

AI-suggesties: alleen voornaam, relatie, leeftijd, toon en taal gaan naar Claude; geen notities, nummers of foto's.
Mislukt of geweigerd = vaste tekst. Er wordt nooit automatisch iets naar vrienden gestuurd.
