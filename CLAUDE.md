# CLAUDE.md - Scovi

## Product

Scovi is a single-user B2B prospecting CRM. Pablo uses it as his personal CRM for KarayCRM prospects, on desktop and phone.

Terrain photos are hidden from the UI since 27/12/2026 (`PHOTO_CAPTURE_ENABLED = false` in `src/domain/shared/constants.ts`). Code, tables and Edge Functions stay in place.

It ingests:

- terrain photos, automatically processed and company-qualified;
- manual CSV files, imported without automatic qualification;
- bulk company lists from the free public business directory (NAF + department), imported without automatic qualification.

It stores companies and contacts in the `leads` table, supports persistent qualification, bulk selection, filtering, cold-email campaign launch through n8n, and campaign event tracking.

Do not describe Scovi as webhook-first or as "not a CRM". CRM is now the product direction.

## Core Rules

### Qualification

- Manual CSV import must leave company and contact qualification at `pending` with null scores.
- Photo processing must qualify the company automatically.
- Never display a missing score as `0`; display `N/A`.
- Company and contact qualification are separate.
- Manual qualification scopes are `lead`, `contacts`, and `both`.
- Qualifying one imported row may update all rows sharing its `source_external_id`.
- Persist scores, roles, reasons and timestamps. Do not rely only on frontend calculations.
- Current manual qualification is deterministic and must not call Claude, Pappers or another paid API unless the product decision explicitly changes.

Company qualification uses:

- target activity and NAF;
- company size;
- contactability;
- legal identification;
- location.

Contact qualification uses:

- decision authority;
- operational proximity to interventions, maintenance or after-sales;
- administrative or commercial influence;
- field-user status;
- available contact channels.

### Imports

- `src/infrastructure/browser/leadImport.ts` parses CSV in the browser.
- It supports one combined CSV or separate company/contact CSV files.
- Keep import keys stable and idempotent.
- Reimporting a row must not erase an existing qualification.
- `source_external_id` groups contacts belonging to the same company.
- Manual imports use `source_matching = 'csv_import'` and `is_from_photo = false`.

### Directory import (free bulk source)

- Edge Function `import-directory` pages the free public API `https://recherche-entreprises.api.gouv.fr/search` (no key, no secret): `activite_principale`, `departement` (comma-separated lists), `etat_administratif=A`, `page`, `per_page=25`. Limit is 7 req/s per IP: calls are throttled to ~6 req/s and `429` honours `Retry-After`.
- Pure mapping/orchestration lives in `supabase/functions/_shared/directory.ts` (unit-tested under Node); UI form rules live in `src/domain/leads/directoryImport.ts`; the modal is `src/components/DirectoryImportModal.tsx`, opened from the Import page.
- Rows use `source_matching = 'directory_import'`, `is_from_photo = false`, `import_key = directory:<siren>` (or `directory:<siren>:<hash(contact)>` when natural-person directors are provided as contacts, max 3, never with email), `source_external_id = directory:<siren>`. Qualification stays `pending` with null scores (`N/A`); campaign stays `not_started`.
- Deduplication is by SIREN across all sources (photo, CSV, Pappers). Existing leads are never modified: inserts use `ON CONFLICT DO NOTHING`, so qualification and campaign state are preserved.
- Companies with `opposition_diffusion_commerciale = true` are skipped. The "created since N months" filter is applied server-side on `date_creation` because the API has no such parameter.
- The result cap applies to new leads created per run; rerunning the same search continues past companies already imported.
- Report returned to the UI: found / created / already present / ignored (with reasons).

### Campaigns

- Campaign launch acts on contacts with an email and status `ready` or `failed`, and only when `email_status` is `valid` or `unchecked`.
- Campaign launch requires an active `manual` webhook configuration pointing to the production n8n webhook.
- Bulk launch must use the current explicit selection, not every filtered lead implicitly.
- n8n workflow source: `Documents/scovi_cold_email_sequence.json`.
- Campaign callback requires both Supabase JWT verification and `x-campaign-secret`.
- Never send `SUPABASE_SERVICE_ROLE_KEY` to n8n.
- Do not deploy `campaign-status` with `--no-verify-jwt`.

### Autopilot

Pablo does not have time to prospect: this is the main path, everything else is manual backup.

- Edge Function `autopilot` decides everything; pure rules live in `supabase/functions/_shared/outreach.ts` (unit-tested). n8n (`Documents/scovi_autopilot.json`) only sends through Gmail, collects replies and writes to Telegram.
- `tick` (every 15 min) returns at most one email: a due follow-up first, else a new prospect found through directory -> Google Places -> website -> `find-email` -> Claude. One contact per company, three messages (day 0, +4 and +6 working days).
- Off by default (`autopilot_settings.enabled`). Only Pablo switches it on.
- Safety rules, do not weaken: `UNIQUE (lead_id, step)` and claim before sending, so a message never leaves twice; no sending if replies have not been collected for 45 min; any reply freezes the sequence before it is read; `outreach_suppressions` is permanent; a Gmail refusal pauses everything and notifies.
- Prospect replies are never answered automatically. Pablo gets a suggested answer.
- No open tracking and no tracked links: the CNIL requires the recipient's consent. Do not add a pixel.
- Google Places is capped at 900 lookups a month, under the 1,000 free ones.
- `autopilot` is deployed with `--no-verify-jwt`: n8n authenticates with `AUTOPILOT_SECRET` (20 characters minimum, refused when missing), `preview` checks the user session itself.

- Tri avant écriture (`supabase/functions/_shared/screening.ts`, testé) : `outreach_exclusions` (SIREN, téléphone ou nom en mots entiers sans accents ni casse) est relue avant chaque envoi, relances comprises, dans `nextProspect`, `nextFollowUp`, les appels conseillés et `webhook-push` (422). Le pilote n'écrit que si le NAF fait partie de ceux des Réglages ; sans NAF, un métier explicite (clim, froid, plomberie, chauffage, électricité) est requis, « maintenance », « installation » et « travaux » seuls ne suffisent pas. `call_first_departements` : aucun premier mail, le prospect va dans les appels conseillés jusqu'à deux appels `no_answer` enregistrés, ou sans téléphone. `autopilot_state = 'review'` : à vérifier (photo sans nom, ou NAF trouvé hors cible alors que la photo montre un métier cible) ; `leads.autopilot_confirmed` (bouton sur la fiche) lève le contrôle du métier, jamais celui des exclusions.
- `process-capture` : sans `nom_commercial` lisible, aucune recherche Sirene, Pappers ni Google. `searchPappers` refuse une recherche sans critère.

### Cold Email

- First sentence: one concrete detail taken from the prospect's own site. `draftProblem` checks that the quoted evidence really is on the site; otherwise a sober trade-specific fallback is sent, never an invented detail.
- Hook (Pablo's decision, 29/12/2026): offer to redo one of their quotes or intervention reports in KarayCRM and send back the result. Ask for the document with the customer's name hidden. Never promise a video, a deadline or an identical copy (`draftProblem` refuses it). A reply with a document attached becomes `interested`; only the file name is read, never its content.
- One KarayCRM feature, one short question that asks for the document. 45 to 95 words, no price, no offer, no link. The Calendly link only appears in the first follow-up.
- Banned wording lives in `BANNED` (`outreach.ts`). The old "je sais que vous recevez beaucoup de mails" opening is retired.
- Signature, origin of the address and opt-out are added by code, never by the model. They are legally required for B2B prospecting.
- Sent as text + light HTML (`emailHtml`): short paragraphs, signature, small legal line. No banner, image or button: it must look like a personal email.
- `Bonjour,` without a name: the gender and the actual reader are unknown.

## Current User Flow

```txt
Photo:
upload -> EXIF -> Claude Vision -> Sirene/Pappers
-> automatic company qualification -> generated sales content

CSV:
parse companies + contacts -> merge -> upsert
-> company score N/A -> contact score N/A

CRM:
filter -> select rows -> qualify lead/contacts/both
-> select campaign-ready contacts -> launch n8n campaign
-> receive sent/follow-up/replied/completed status callbacks
```

## Architecture

```txt
src/
  domain/
    shared/types.ts
    shared/constants.ts
    leads/lead.ts
    leads/relevance.ts
    leads/contact.ts
  application/
    ports/dataGateway.ts
    services/importCapture.ts
    services/leadActions.ts
    services/webhookSettings.ts
  infrastructure/
    browser/exif.ts
    browser/image.ts
    browser/csv.ts
    browser/leadImport.ts
    supabase/client.ts
    supabase/repository.ts
  presentation/hooks/useRealtimeResource.ts
  hooks/
  pages/
  components/

supabase/
  migrations/
  functions/
    _shared/api.ts
    _shared/confreres.ts
    _shared/qualification.ts
    _shared/sales-context.ts
    process-capture/
    search-confreres/
    generate-plan/
    webhook-push/
    campaign-status/
    qualify-leads/
    enrich-digital/
```

Respect the existing layered architecture:

- domain code has no I/O;
- application services orchestrate ports;
- Supabase calls stay in infrastructure adapters or Edge Functions;
- pages coordinate UI state but should not duplicate business rules.

## Database

The migrations are the source of truth:

```txt
001_initial_schema.sql
002_no_auth_local_mode.sql
003_lead_import_campaigns.sql
004_qualification_workflow.sql
005_digital_footprint.sql
006_shared_accounts.sql
007_revoked_member_account.sql
008_legacy_capture_storage_paths.sql
009_directory_import.sql
010_email_discovery.sql
011_follow_ups.sql
012_autopilot.sql
013_outreach_exclusions.sql
```

Important `leads` field groups:

- company identity: names, SIREN/SIRET, NAF, activity, size and location;
- contact identity: first name, last name, title, email, phone and LinkedIn;
- grouping: `import_key`, `source_external_id`, `parent_lead_id`;
- identification: `confidence_score`, `source_matching`;
- email traceability: `email_source` (`capture|import|website|manual`), `email_source_url`, `email_status` (`unchecked|valid|invalid_syntax|no_mx|not_found`), `email_checked_at`;
- company qualification: status, score, reason and timestamp;
- contact qualification: status, score, role, reason and timestamp;
- campaign: status, timestamps, error and n8n execution ID;
- follow-up: `next_action_at` (calendar day), `next_action`;
- sales content: summary, angle, call script and cold email.

Lead `status`: `identified | enriched | actionable | contacted | interested | won | lost | archived`. The last three are closed: never in the agenda, never campaign-ready.

`lead_activities` is the exchange history (`call|email|meeting|note`, outcome, body). Always write through the `log_lead_activity` RPC: it saves the exchange, status and next action in one transaction.

Qualification status values:

```txt
pending | qualified | failed
```

Campaign status values:

```txt
not_started | ready | queued | sent | follow_up_1 | follow_up_2
| replied | completed | failed | stopped
```

## Edge Functions

### `process-capture`

Downloads the photo, extracts visible data with Claude Vision, identifies the company through Sirene/Pappers, calculates identification confidence and company qualification, generates sales content, creates the lead, invokes `enrich-digital`, and optionally finds similar companies.

### `enrich-digital`

Accepts `{ "lead_id": "uuid" }`. Uses one Google Places API (New) Text Search call, validates the first result against the lead address, and persists the Google Business Profile fields, digital segment, suggested offer and check timestamp. A Google outage must not make `process-capture` fail; the function is independently rerunnable.

### `qualify-leads`

Accepts:

```json
{
  "lead_ids": ["uuid"],
  "scope": "lead|contacts|both"
}
```

It groups imported rows by `source_external_id`, persists company qualification across the group, and persists contact qualification per contact.

### `webhook-push`

For `campaign: true`, sends the contact and cold-email payload to active manual webhook configurations. On success it marks the campaign `queued`.

### `campaign-status`

Receives status callbacks from n8n. Protected by Supabase JWT plus `CAMPAIGN_CALLBACK_SECRET`.

### `import-directory`

Accepts `{ "naf": ["43.22A"], "departements": ["971"], "max_age_months": 12|null, "active_only": true, "max_results": 500 }`. Free public directory API, no secret, no paid call. Returns `{ found, created, alreadyPresent, ignored, ignoredReasons, totalAvailable, pagesFetched, truncated }`. Requires the Supabase JWT (deployed with JWT verification).

### `find-email`

Accepts `{ "lead_id": "uuid" }` (service role or authenticated account, like `enrich-digital`). Light crawl, no headless browser, no paid tool (no Hunter/Dropcontact, no PagesJaunes). Pure logic in `supabase/functions/_shared/email-discovery.ts` (unit-tested under Node); UI rules in `src/domain/leads/emailStatus.ts`.

- A lead that already has an email is never overwritten: only syntax + MX are checked and `email_status` is updated.
- Otherwise, with `website_url` (or `site_web`): fetch the home page + at most 3 candidate pages (contact, mentions legales, a-propos) found in its links; 8 s timeout and 500 KB max per page, explicit User-Agent, `robots.txt` Disallow respected.
- Only pro addresses on the site's domain (or a subdomain) are kept; free mailboxes (gmail, orange...) are rejected unless identical to the email already entered at capture. Priority: `contact@` > direction/named > `devis@`/`info@` > others.
- MX check through DNS-over-HTTPS (Cloudflare). Writes `email`, `email_source = 'website'`, `email_source_url`, `email_status`, `email_checked_at`. No email found: `email_status = 'not_found'` ("Telephone seulement" badge and filter, excluded from sequences).
- `enrich-digital` calls it at the end inside a try/catch: a network error never fails `process-capture`.
- Campaign eligibility: only `email_status` `valid` or `unchecked` (existing leads not yet checked stay eligible). `invalid_syntax`, `no_mx` and `not_found` are excluded in the UI (`canLaunchCampaign`) and server-side in `webhook-push` (422).

- CRM bulk action "Vérifier emails" (`src/domain/leads/emailCheck.ts`): verifies existing emails, and searches the site for selected leads without one. One search per company, so the same `contact@` is not copied onto every contact. Leads with neither email nor site are skipped, never marked `not_found`.

### `autopilot`

Actions `tick`, `sent`, `failed`, `match`, `inbound`, `digest` for n8n; `preview` for the settings page. See "Autopilot".

### `search-confreres`

Uses Pappers to find active companies with the same NAF and department.

### `generate-plan`

Builds a call plan from current leads and generated sales content.

## UI Expectations

### Aujourd'hui (home)

Rules live in `src/domain/leads/followUp.ts`. Each open lead appears in one group at most: replied, overdue, today, no next action, next 7 days, to start (5 max, one per company). Outcomes propose a status and a next action; weekend dates move to Monday.

The old manual n8n sequence does not read the lead status: closing a lead mid-sequence does not stop its follow-ups, and the UI warns about it. The autopilot does read it.

### Leads CRM

Must support:

- explicit row selection;
- select all filtered results;
- bulk qualification and campaign launch;
- filters for text, activity, NAF, size, score including `N/A`, source, qualification, campaign, email and dates;
- separate line and unique-company counts;
- responsive desktop and mobile behavior.

Search, status, email, campaign and sort stay visible; other filters are behind "Filtres". Campaigns launch from the selection bar only. The filter panel is not sticky.

### Lead Detail

Shows:

- company and identification details;
- `N/A` for unqualified company scores;
- selected contact and all company contacts;
- persisted contact qualification;
- recommended decision, operational and administrative contacts;
- manual qualification menu;
- scripts, cold email, notes and campaign information.

Legacy `Push CRM` and `Push all` actions are intentionally hidden. Do not reintroduce them without a new product decision.

## Commands

```bash
npm install
npm run dev
npm run build
npm run test:unit
npm run test:e2e

supabase db push
supabase functions deploy process-capture enrich-digital find-email search-confreres generate-plan webhook-push campaign-status qualify-leads import-directory
supabase functions deploy autopilot --no-verify-jwt
```

Required Supabase secrets:

```txt
ANTHROPIC_API_KEY
PAPPERS_API_KEY
INSEE_API_KEY
CAMPAIGN_CALLBACK_SECRET
AUTOPILOT_SECRET
GOOGLE_PLACES_API_KEY
```

`INSEE_CONSUMER_KEY` and `INSEE_CONSUMER_SECRET` remain supported as fallback credentials.

## Verification

Before completing a change:

1. Run `npm run build` and `npm run test:unit`.
2. Run `npm run test:e2e` for user-facing workflow changes.
3. Run `git diff --check`.
4. If schema or Edge Functions changed, apply/deploy them and verify remote state.

Current E2E coverage runs on desktop Chromium and Pixel 7 mobile emulation.

## Known Limitations

Not implemented:

- email or phone enrichment of directory-imported companies (the public directory provides neither; contacts are directors without email);
- automatic web search for official company websites;
- crawling of people's names; only public pro emails found on the company's own site are collected (see `find-email`);
- Hunter/Dropcontact email verification;
- PagesJaunes scraping;
- teams, roles, billing or multi-tenant product behavior.

Directory import depends on the public API's availability and on its 7 req/s limit; it must stay free (no Pappers or other paid call).

Do not implement PagesJaunes scraping without an explicit legal/product review.
