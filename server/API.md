# Jarig API

JSON tenzij anders vermeld. Fouten: `{ "error": "Nederlandse melding", "code"?: "vaste_code" }` met status 400/401/404/429/501.
Tonen: `luchtig`/`warm`/`grappig`; de Engelse namen `short`/`personal`/`funny` worden ook geaccepteerd (en opgeslagen als de Nederlandse).
Na inloggen staat er een httpOnly-cookie `jarig_session` (SameSite=Lax); `Authorization: Bearer <token>` werkt ook.
Het contract van de frontend staat in `API.md` van de repo `verjaardag-in-zicht`; deze server volgt dat.

## Auth
| | |
|---|---|
| `POST /api/auth/magic-link` `{email, language?}` | stuurt inlogmail met link én 6-cijferige code (`language: "en"` = Engelse mail); 429 bij meer dan 1 per minuut. Een nieuwe aanvraag maakt de vorige code/link ongeldig |
| `POST /api/auth/verify-code` `{email, code}` | voor de iOS-app → `{token, expires_in_days, profile}`; geen cookie. Max. 5 pogingen per code, 15 min geldig. Fouten: `code` = `invalid_code` / `code_expired` |
| `GET /api/auth/callback?token=` | (link uit de mail) → zet de cookie en stuurt door naar `APP_URL/welkom`, of `APP_URL/welkom?fout=<melding>` |
| `GET /api/auth/google` | → Google; terug via `/api/auth/google/callback` → zelfde redirect als hierboven. 501 als niet ingesteld |
| `POST /api/auth/logout` | sessie ongeldig maken |

## Profiel
| | |
|---|---|
| `GET /api/me` | `{id,email,whatsapp_number,whatsapp_verified,whatsapp_verified_at,whatsapp_opt_in_at,timezone,notify_time,reminder_offsets,channel_whatsapp,channel_email,default_tone,default_language,onboarded,created_at}` |
| `PATCH /api/me` | elk van: `timezone` (IANA), `notify_time` ("HH:MM", per 15 min), `reminder_offsets` (subset van [0,1,7]), `channel_whatsapp`, `channel_email` (min. één aan), `default_tone` (luchtig/warm/grappig), `default_language` (nl/en), `whatsapp_number`, `whatsapp_opt_in` (bool), `onboarded` → geeft profiel terug |
| `POST /api/me/whatsapp/send-code`, `POST /api/me/whatsapp/verify` | nog 501 (stap 5) |
| `POST /api/me/test-reminder` | stuurt testmail → `{ok, channels}` |
| `GET /api/export.csv` | CSV `naam,datum,telefoon,relatie,notitie` |
| `DELETE /api/me` | account en alle gegevens direct weg |

## Contacten
Contact: `{id,name,birth_day,birth_month,birth_year|null,relation(vriend|familie|collega|anders),phone|null,language|null,tone|null,notes|null,reminders_enabled,created_at}`

| | |
|---|---|
| `GET /api/contacts` | lijst |
| `POST /api/contacts` | nieuw contact (`name`, `birth_day`, `birth_month` verplicht) → 201 |
| `PATCH /api/contacts/:id` | velden bijwerken (ook `reminders_enabled` voor pauzeren) |
| `DELETE /api/contacts/:id` | verwijderen |
| `POST /api/contacts/bulk` `{contacts:[...], skip_duplicates?}` | max 2000; alleen met `skip_duplicates: true` slaat de server dubbelen (zelfde naam, of naam+datum) over → `{added:[ids], skipped}` |
| `POST /api/contacts/bulk-delete` `{ids}` | voor "Ongedaan maken" → `{deleted}` |
| `GET /api/contacts/:id/suggestion` | `{year,text,source}` voor de eerstvolgende verjaardag. `source`: `ai`, `template` of `user` |
| `POST /api/contacts/:id/suggestion` | nieuwe suggestie maken (AI als ingesteld; bij daglimiet vaste tekst met `limited: true`) |
| `PUT /api/contacts/:id/suggestion` `{text}` | eigen tekst opslaan |
| `GET /api/contacts/:id/reminders` | `[{id,birthday_date,offset_days,channel,status,error,sent_at}]` |

## Overig
- `GET /r/:token`: korte link uit de reminder → `wa.me/<nummer>?text=<suggestie>`, of een kopieerpagina zonder nummer.
- `GET /health`
