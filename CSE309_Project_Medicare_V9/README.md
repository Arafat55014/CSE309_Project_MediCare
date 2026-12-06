# CSE 309 Project Medicare V9
Academic demonstration. Use fictional records only; not production clinical software.

## Run
Node.js 18+. Create a Supabase project, apply [`supabase/schema.sql`](./supabase/schema.sql) in its SQL Editor, then copy `.env.example` to `.env` in the project root and set `SUPABASE_URL` to the HTTPS Project URL from Supabase settings (not the Postgres connection string) and `SUPABASE_SERVICE_ROLE_KEY` to the backend-only secret (not the public anon key). Start from the project root with `npm --prefix backend start`, then open http://localhost:8000. The backend uses Supabase Postgres by default; it stores the existing application state in a private `jsonb` row to preserve the current route and data model. Keep one backend server instance running because the existing in-memory app model is not designed for horizontal scaling. The service-role key must never be added to frontend code.

To migrate existing local records before the first Supabase startup, configure the Supabase environment variables, then run `npm --prefix backend run migrate:supabase`. The migration imports `backend/data.json` and refuses to overwrite an existing Supabase state row. Back up the local file before migration. Supabase is not configured in this workspace, so add your own project URL and secret key to the ignored `.env` file.

Local-only development and regression tests can explicitly use `DATABASE_PROVIDER=local`; set `DATA_FILE` to choose a JSON path. The default login/password flow remains in the Medicare backend (user hashes and active sessions are stored in Supabase); Supabase Auth is not enabled.

## Demo login
All existing demo accounts use `Demo123!`: patient, sarah, rahman, hasan, nusrat, receptionist. Select matching role.

## Navigation
- Patient lands on Health Tracker; Medicine Reminder, Telemedicine, Prescriptions & History, Health Reports. No Overview/Settings.
- Doctor lands on Patient Queue & Prescriptions; Consultation Appointments and Schedule & Slots. Consultation details remain reachable within appointments, not a separate Clinical Care menu.
- Receptionist lands on Queue & Billing (Queue first, Billing tab for selected visit); Register Patient separately creates patient account without creating visit. Queue assignment selects registered patient, doctor, date and available time.

## Backend
Health measurements: authenticated GET/POST `/api/health/records`, GET/PUT/DELETE `/api/health/records/:id`, persisted per patient, optional BP metadata and numeric validation. Health reports use saved records. The Node backend persists users, password hashes, sessions, appointments, health data, reminders, schedules, notices, prescriptions, chat, doctor settings, and payment history to Supabase Postgres. Telemedicine uses the doctor directory, date-specific slots, server-priced checkout, and `/api/v6/session?room=...` role/status checks. The current `/api/v7/payments` flow uses the bKash-hosted Tokenized Checkout sandbox only when explicitly enabled and fully configured; callbacks execute and verify payments server-side before confirming appointments. Otherwise, a clearly labeled local demo mode remains available. No wallet credentials are collected by Medicare. Nagad is demo-only pending authorized integration details. Consultation notes, prescriptions and patient-approved sharing use existing V4 endpoints. Receptionist cannot edit online checkout payment amounts. Registration `/api/v6/register` checks staff role and duplicate details.

## Tests
Install the Python API-test dependency, then run all validation and API regression tests from the project root:

```sh
python3 -m pip install requests
npm --prefix backend test
```

For browser smoke tests, also install Playwright and its Chromium browser:

```sh
python3 -m pip install playwright
python3 -m playwright install chromium
npm --prefix backend run test:browser
```

Both runners explicitly use temporary local JSON storage and leave `backend/data.json` and Supabase untouched. GitHub Actions runs the API and browser smoke suites. Some original pages load Chart.js/Tailwind from a CDN, so those pages need internet access for those libraries. PDF uses browser Print/Save PDF.

## V8 changes
All active feature pages use one shared left sidebar (`navigation.js`, `legacy-nav.js`, `legacy-nav.css`). Mobile uses a collapsible left drawer; legacy portal entries direct users to the active portal or workspace. Health Tracker is rebuilt with eight stored numeric measurements, BP metadata, per-metric cards, a dual-series BP chart, 1/7/30-day rolling windows, edit/delete and measurement history. Empty charts remain empty until records are saved. The patient portal has no separate Overview or Settings page.

The initial V8 checkout was a bKash/Nagad local simulator. V9 replaces its hosted-provider path with the official bKash sandbox API while retaining demo mode when sandbox integration is not configured. See the setup steps below; a sandbox result must be tested with merchant-authorized credentials before describing it as an end-to-end provider integration.

Calendar dates are validated as real Gregorian dates throughout backend scheduling, prescription reminders, and demo checkout. Automated Node.js validation tests, API regression tests, and browser smoke tests run in GitHub Actions. Doctor prescription legacy pages still use CDN Tailwind.

## V9 changes
Health Tracker adds custom date ranges, searchable history and CSV export. Medicine Reminder supports additional prescribed times, medication details, refill/adherence notices, and week/month calendar navigation; reminder saves are validated by the API and report failures without silently losing edits. Doctor prescription pages use the shared asynchronous API client, load authorized patient profile and health data, and save draft/final prescriptions through the backend. The legacy dashboard entry now gives users a clear link to the current portal instead of redirecting without context.

### bKash sandbox setup

The bKash adapter follows the current [official Tokenized Checkout without Agreement guide](https://developer.bka.sh/docs/tokenized-without-agreement.md), including [Grant Token](https://developer.bka.sh/docs/grant-token.md), [Create Payment](https://developer.bka.sh/docs/create-payment-3.md), [Execute Payment](https://developer.bka.sh/docs/execute-payment-4.md), and [Query Payment](https://developer.bka.sh/docs/query-payment.md). It uses the official sandbox host and redirects to the `bKashURL` returned by Create Payment. Do not configure production endpoints or claim a successful provider integration until authorized sandbox checkout and callback verification have actually been tested.

1. Obtain authorized bKash sandbox credentials and a publicly reachable HTTPS callback URL from the merchant/provider onboarding process. The callback URL must route to this backend.
2. Copy `.env.example` to `.env`. Set `BKASH_SANDBOX_ENABLED=true`, `BKASH_APP_KEY`, `BKASH_APP_SECRET`, `BKASH_USERNAME`, `BKASH_PASSWORD`, and `BKASH_CALLBACK_BASE_URL`. Keep `.env` private; it is ignored by Git.
3. Restart the backend with `cd backend && npm start`. Without sandbox credentials and the explicit enable flag, the app only offers local demo bKash/Nagad checkouts. In sandbox mode, the bKash wallet number, OTP, and PIN are entered only on bKash's hosted checkout page.

The backend validates the doctor fee and available slot, reserves the slot while checkout is pending, and confirms the telemedicine appointment only after Execute Payment and Query Payment verify the payment ID, invoice, amount, currency, intent, completion status, and transaction ID. Failed, cancelled, and expired intents do not create appointments. Patients can review payment history and print verified receipts. Nagad has a separate disabled adapter; no Nagad API calls or credentials are implemented until an authorized API contract is available.

This project remains an academic demo using fictional records; it is not suitable for real clinical use or production payment processing.
