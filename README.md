# CSE309_Project_MediCare

Academic demonstration using fictional records only; not production clinical software.

## Repository layout

```text
backend/
frontend/
supabase/
tests/
.env
.env.example
package.json
README.md
```

The Git repository root is the project root. Keep `.git/` at this level; do not open or initialize a nested repository.

## Run

Node.js 18+ is required. Copy `.env.example` to `.env`, configure the Supabase project URL and server-only service-role key, then execute [`supabase/setup.sql`](supabase/setup.sql) in the Supabase SQL Editor. This is the complete, dependency-ordered schema, including the QR wallet tables and atomic payment RPCs; it enables RLS, grants only the backend service role, and requests a PostgREST schema-cache reload. Start from the repository root:

```sh
npm start
```

The app is available at http://localhost:8000. `npm start` also works from `backend/`. The service-role key must never be added to frontend code. For local-only demonstrations, set `DATABASE_PROVIDER=local` and `DATA_FILE=backend/data.json` when launching from the repository root; the test runners use isolated temporary local data.

Supabase persists entities in relational tables with foreign keys, unique constraints, indexes, and RLS. The backend still maintains one in-memory application model per process, so run one server instance. PostgreSQL uniqueness prevents two active appointments or pending payment intents claiming the same doctor/time slot. QR wallet deduction, transaction creation, and appointment confirmation are one locked PostgreSQL RPC transaction; other application writes still use the existing persistence model.

### Environment variables

The backend automatically loads the repository-root `.env` when started from either the repository root or `backend/`. `SUPABASE_URL` must be the HTTPS Project URL from Supabase settings, not a PostgreSQL connection string. Keep `.env` private; it is ignored by Git. `DEMO_PAYMENT_ENABLED=true` enables the Medicare academic wallet. For a deployment, set `APP_BASE_URL` to its HTTPS URL. For local testing, the backend detects a private LAN IPv4 address when `APP_BASE_URL` is blank; an explicit reachable LAN URL takes precedence. The server binds to `HOST=0.0.0.0` by default so other devices can reach it. Keep the computer on trusted Wi-Fi and allow the app's port through the OS firewall only on the private network.

### Existing Supabase database migration

Do not remove the existing `medicare_state` table. First back up your project, then follow the matching path in [`supabase/migration_guide.md`](supabase/migration_guide.md). A fresh project uses only `setup.sql`; an existing relational 9.1 project applies any missing numbered migrations, ending with migration 005. Do not run `schema.sql` and `setup.sql` one after the other.

1. [`supabase/migrations/001_backup_legacy_state.sql`](supabase/migrations/001_backup_legacy_state.sql) to copy the legacy row to `medicare_state_backup` without changing `medicare_state`. Skip this step if the legacy table does not exist.
2. [`supabase/setup.sql`](supabase/setup.sql) only when initializing a fresh project or when the existing tables already match this schema. For an existing older relational project, apply its missing incremental migrations instead of assuming `CREATE TABLE IF NOT EXISTS` upgrades old columns.

Then preview and run the importer from the repository root:

```sh
npm run migrate:supabase -- --source=supabase --dry-run
npm run migrate:supabase -- --source=supabase
```

To migrate `backend/data.json` instead, use `--source=local`. The importer creates a timestamped backup before importing local data. It inserts missing records, rejects conflicting IDs, verifies imported records, and does not drop either legacy table. See [`supabase/migration_guide.md`](supabase/migration_guide.md) for rollback and relationship details. No migration is needed for a fresh Supabase project. After `setup.sql`, optionally run [`supabase/seed.sql`](supabase/seed.sql) to add fictional department names; it does not overwrite existing departments or create demo accounts.

For an existing earlier 9.1 relational schema, apply the missing migrations in order: `002_daily_wellness_tracker.sql`, `003_virtual_consultation.sql`, [`supabase/migrations/004_dynamic_qr_wallet.sql`](supabase/migrations/004_dynamic_qr_wallet.sql), then [`supabase/migrations/005_persistent_auth.sql`](supabase/migrations/005_persistent_auth.sql). The latest migration adds an atomic patient-registration RPC; bearer sessions are hashed in the existing `sessions.token` column and verified directly against Supabase on protected requests. A fresh project needs only `setup.sql`, which contains all migration outcomes.

### Demo accounts

Existing demo accounts use `Demo123!`: patient, sarah, rahman, hasan, nusrat, receptionist, and admin. Select the matching role at login.

## Current application

- **Patient:** five-section Health Tracker (optional daily wellness, self-reported symptoms, clinical measurements, laboratory results, trends and history), Medicine Reminder, Telemedicine, Prescriptions & History, Health Reports.
- **Doctor:** Patient Queue & Prescriptions, Consultation Appointments, Schedule & Slots.
- **Receptionist:** Queue & Billing, Register Patient.
- **Admin:** doctor and patient management, department management, financial reports, activity logs.

Health records, wellness check-ins, symptoms, lab results, reminders, appointments, prescriptions, payment intents, QR payment sessions, demo wallets, notifications, and doctor schedules use the backend API and relational persistence. Patient health sharing is opt-in and limited to doctors assigned to the patient's visits; private notes and lab attachment paths are not shared. The tracker does not upload lab files, provide guaranteed browser alarms, diagnose conditions, or recommend treatment.

The current backend is not horizontally scalable. The QR payment and appointment confirmation is transaction-wrapped; unrelated multi-record operations are not. This is an academic demo, not production clinical software.

## Tests

Install the Python API-test dependency if needed:

```sh
python3 -m pip install requests
```

From the repository root, run:

```sh
npm test
npm run test:browser
```

Browser tests also require Playwright and its Chromium browser:

```sh
python3 -m pip install playwright
python3 -m playwright install chromium
```

The regression runners use temporary local JSON files and a mocked Supabase REST API; they do not write to the configured Supabase project or `backend/data.json`. Some pages load Chart.js/Tailwind from CDNs and need internet access.

## Vercel

The repository root is the Vercel project root (`.`). [`vercel.json`](vercel.json) publishes `frontend/` as the static output, so `/` serves the actual `frontend/index.html` and root-relative CSS/JS/image URLs continue to work. Its explicit `/api/:path*` rewrite sends all API requests to the Node function in [`api/index.js`](api/index.js), preserving the original API route for the backend handler. Local `npm start` still starts the normal HTTP server.

The root `package.json` and lockfile include the backend's `qrcode` dependency for Vercel's install/build. In Vercel Project Settings, set **Root Directory** to `.`, **Framework Preset** to **Other**, and leave the Build Command at its default/blank value; the output directory is configured as `frontend` in `vercel.json`.

Set these server-side Environment Variables for Preview and Production:

```text
DATABASE_PROVIDER=supabase
SUPABASE_URL=https://<project-ref>.supabase.co
SUPABASE_SERVICE_ROLE_KEY=<server-only-service-role-key>
DEMO_PAYMENT_ENABLED=true
```

Set `APP_BASE_URL=https://<your-deployment-domain>` when using a custom/stable domain. If it is unset, QR links use Vercel's `VERCEL_URL` deployment hostname and HTTPS. Never add the service-role key to frontend variables (for example, `NEXT_PUBLIC_*` or `VITE_*`). Apply the Supabase schema before deployment. Vercel's filesystem is not persistent, so `DATABASE_PROVIDER=local` is rejected there; use Supabase for durable accounts, appointments, and demo wallet transactions.

The integration smoke test exercises the Vercel function adapter, static output paths, authenticated API routes, and HTTPS QR base URL using isolated local storage. It does not deploy to Vercel or connect to a live Supabase project. The existing backend keeps an in-memory working model per function instance, so this academic app is not designed for high-concurrency or horizontally scaled production traffic.

Use `GET https://<deployment-domain>/api/healthz` to inspect database readiness after deployment. The endpoint reports only initialization state, storage provider, connectivity, schema status, and sanitized operation/table/PostgREST error codes; it never returns credentials, user data, or patient records. A healthy response is HTTP 200; an unavailable or incompletely initialized database returns HTTP 503. Check Vercel Function Logs for the matching `medicare_database_startup_failed` event when initialization fails.

## Medicare dynamic QR demo wallet

The Telemedicine checkout creates a new 5-minute QR for each appointment. The QR contains a cryptographically random, single-session token; only its SHA-256 hash is stored. The mobile page requires the patient's Medicare account and shows only the merchant, reference, fee, and virtual balance—never patient or medical details. The first wallet has BDT 5,000 of non-redeemable fictional credits. No deposits, withdrawals, real wallet numbers, PINs, passwords, OTPs, or real money are involved.

The desktop checkout polls Medicare for payment status and stops when the payment reaches a terminal state. A successful locked database transaction deducts the server-stored fee, records a unique simulated transaction, and confirms the appointment. Medicare then creates the appointment's Jitsi room once; the checkout can retry room setup without charging again. Patients print receipts from the checkout or payment history. An administrator can reset demo credits in **Administration → Fictional demo wallets**; reset actions are recorded in wallet history.

For two-device local testing, copy `.env.example` to `.env`. The backend can detect the LAN address automatically; set `APP_BASE_URL` explicitly when the computer has multiple network interfaces or the detected address is not the one the phone can reach:

```text
HOST=0.0.0.0
APP_BASE_URL=http://192.168.1.25:8000
DEMO_PAYMENT_ENABLED=true
```

Replace `192.168.1.25` with the trusted computer's actual private IP. Start the server with `npm start`, open the same LAN URL on the desktop, then scan its QR using a phone on that trusted network and sign in with the fictional patient account. For deployment, use the public HTTPS application URL. Ensure the deployment supports persistent PostgreSQL storage, HTTPS, and the long-running backend routes; the repository's current server is not a serverless deployment.

The `qrcode` npm dependency is already declared. Fresh installs use the existing backend manifest and lockfile.

## Optional legacy bKash sandbox adapter

The bKash adapter follows the [official Tokenized Checkout without Agreement guide](https://developer.bka.sh/docs/tokenized-without-agreement.md), including [Grant Token](https://developer.bka.sh/docs/grant-token.md), [Create Payment](https://developer.bka.sh/docs/create-payment-3.md), [Execute Payment](https://developer.bka.sh/docs/execute-payment-4.md), and [Query Payment](https://developer.bka.sh/docs/query-payment.md). Test only with authorized sandbox credentials.

The current Telemedicine checkout does not invoke this optional legacy adapter. The dynamic QR wallet is the project presentation payment flow and requires no provider credentials.

## Scheduled Jitsi consultations

The patient and doctor portals share a consultation record created only after the appointment payment is confirmed. The record has one cryptographically random Jitsi room per appointment, stores UTC timestamps, and never puts patient names or medical information in the room URL. The appointment pages display times in `Asia/Dhaka`. The backend—not the browser countdown—enforces the configured early-join window (`CONSULTATION_EARLY_JOIN_MINUTES`, default `10`).

Configure these server-only variables in the repository-root `.env`:

```text
JITSI_DOMAIN=meet.jit.si
CONSULTATION_EARLY_JOIN_MINUTES=10
PRESENTATION_DEMO_MODE=false
PRESENTATION_DEMO_USERNAMES=patient,rahman
```

For an academic presentation, explicitly set `PRESENTATION_DEMO_MODE=true` and list only fictional patient/doctor usernames that are permitted to use the short-notice demo appointment. The sample accounts `patient` and `rahman` are allowlisted by the example value; the mode remains disabled by default. The patient uses **Create a 3-minute presentation appointment**, verifies the Medicare demo payment code, then joins from the waiting room; the assigned doctor starts the same appointment from **Consultation Appointments**. Normal booking rules are unchanged.

The meeting page embeds the official Jitsi Meet IFrame API from the configured domain and offers an authorized external-link fallback. Browser camera/microphone permissions are requested by the browser/Jitsi; Medicare does not bypass host authentication. The waiting screen is a Medicare scheduling screen, not a Jitsi-secured lobby. `meet.jit.si` is a public service: room names are unguessable but are not access control, and Medicare cannot revoke a copied public URL. Use fictional accounts and records only. Do not use public Jitsi for clinical care or transmit real health details; production use requires an authenticated/private deployment and an appropriate privacy/security review.

After confirming the base schema on an existing Supabase project, apply [`supabase/migrations/003_virtual_consultation.sql`](supabase/migrations/003_virtual_consultation.sql), then run [`supabase/verify.sql`](supabase/verify.sql). A fresh project needs only [`supabase/setup.sql`](supabase/setup.sql), which includes the consultation tables, indexes, RLS, service-role permissions, and PostgREST reload.
