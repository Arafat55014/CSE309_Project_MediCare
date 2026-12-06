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

Node.js 18+ is required. Copy `.env.example` to `.env`, configure the Supabase project URL and server-only service-role key, then execute [`supabase/setup.sql`](supabase/setup.sql) in the Supabase SQL Editor. This is the complete, dependency-ordered schema; it also enables RLS, grants the backend service role, and requests a PostgREST schema-cache reload. Start from the repository root:

```sh
npm start
```

The app is available at http://localhost:8000. `npm start` also works from `backend/`. The service-role key must never be added to frontend code. For local-only demonstrations, set `DATABASE_PROVIDER=local` and `DATA_FILE=backend/data.json` when launching from the repository root; the test runners use isolated temporary local data.

Supabase persists entities in relational tables with foreign keys, unique constraints, indexes, and RLS. The backend still maintains one in-memory application model per process, so run one server instance. PostgreSQL uniqueness prevents two active appointments or pending payment intents claiming the same doctor/time slot.

### Environment variables

The backend automatically loads the repository-root `.env` when started from either the repository root or `backend/`. `SUPABASE_URL` must be the HTTPS Project URL from Supabase settings, not a PostgreSQL connection string. Keep `.env` private; it is ignored by Git.

### Existing Supabase database migration

Do not remove the existing `medicare_state` table. First back up your project, then execute these SQL files manually in this order:

1. [`supabase/migrations/001_backup_legacy_state.sql`](supabase/migrations/001_backup_legacy_state.sql) to copy the legacy row to `medicare_state_backup` without changing `medicare_state`. Skip this step if the legacy table does not exist.
2. [`supabase/setup.sql`](supabase/setup.sql) to create or complete the relational schema, including the Health Tracker tables. If PostgREST immediately reports a missing relation, wait briefly for the cache reload and restart the backend.

Then preview and run the importer from the repository root:

```sh
npm run migrate:supabase -- --source=supabase --dry-run
npm run migrate:supabase -- --source=supabase
```

To migrate `backend/data.json` instead, use `--source=local`. The importer creates a timestamped backup before importing local data. It inserts missing records, rejects conflicting IDs, verifies imported records, and does not drop either legacy table. See [`supabase/migration_guide.md`](supabase/migration_guide.md) for rollback and relationship details. No migration is needed for a fresh Supabase project. After `setup.sql`, optionally run [`supabase/seed.sql`](supabase/seed.sql) to add fictional department names; it does not overwrite existing departments or create demo accounts.

If a project already has the earlier 9.1 relational schema installed, apply [`supabase/migrations/002_daily_wellness_tracker.sql`](supabase/migrations/002_daily_wellness_tracker.sql) for the Health Tracker, then [`supabase/migrations/003_virtual_consultation.sql`](supabase/migrations/003_virtual_consultation.sql) for scheduled Jitsi consultations. Do not apply incremental migrations after the current complete `setup.sql`.

### Demo accounts

Existing demo accounts use `Demo123!`: patient, sarah, rahman, hasan, nusrat, receptionist, and admin. Select the matching role at login.

## Current application

- **Patient:** five-section Health Tracker (optional daily wellness, self-reported symptoms, clinical measurements, laboratory results, trends and history), Medicine Reminder, Telemedicine, Prescriptions & History, Health Reports.
- **Doctor:** Patient Queue & Prescriptions, Consultation Appointments, Schedule & Slots.
- **Receptionist:** Queue & Billing, Register Patient.
- **Admin:** doctor and patient management, department management, financial reports, activity logs.

Health records, wellness check-ins, symptoms, lab results, reminders, appointments, prescriptions, payment intents, sessions, notifications, and doctor schedules use the backend API and relational persistence. Patient health sharing is opt-in and limited to doctors assigned to the patient's visits; private notes and lab attachment paths are not shared. The tracker does not upload lab files, provide guaranteed browser alarms, diagnose conditions, or recommend treatment. bKash hosted checkout is enabled only with explicitly configured authorized sandbox credentials. Nagad remains demo-only; no wallet PINs or OTPs are collected.

The current backend is not horizontally scalable, and multi-record operations are not yet wrapped in database RPC transactions. This is an academic demo, not production clinical software.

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

There was no Vercel configuration in the repository. If an existing Vercel project was configured with the former nested folder as its Root Directory, change **Project Settings → General → Root Directory** to `.` and redeploy. The current backend starts a long-running Node HTTP listener, which is not a Vercel serverless function; a Vercel deployment will need a serverless API adapter or a separate host for the backend. No nonfunctional Vercel configuration was added.

## Payment sandbox

The bKash adapter follows the [official Tokenized Checkout without Agreement guide](https://developer.bka.sh/docs/tokenized-without-agreement.md), including [Grant Token](https://developer.bka.sh/docs/grant-token.md), [Create Payment](https://developer.bka.sh/docs/create-payment-3.md), [Execute Payment](https://developer.bka.sh/docs/execute-payment-4.md), and [Query Payment](https://developer.bka.sh/docs/query-payment.md). Test only with authorized sandbox credentials.

For authorized sandbox checkout, set `BKASH_SANDBOX_ENABLED=true` and configure `BKASH_APP_KEY`, `BKASH_APP_SECRET`, `BKASH_USERNAME`, `BKASH_PASSWORD`, and a public HTTPS `BKASH_CALLBACK_BASE_URL` in the server-only `.env`. Medicare redirects only to the genuine hosted checkout URL returned by the bKash sandbox API; it never constructs or substitutes a public demo homepage URL. The callback and server-side provider verification determine payment status.

Without authorized sandbox credentials, the Telemedicine checkout uses the **Medicare Academic Payment Simulator**. Select a doctor and slot, click **Start Demo Payment**, and verify the displayed fictional code in the Medicare interface. No wallet number, PIN, password, or OTP is collected; the code is not an SMS or official bKash verification. Successful simulation creates a `TEST-` transaction, saves the demo payment, confirms the appointment, and provides a printable receipt labelled as not verified by bKash. This flow processes no real money. Demo payment verification challenges are held in server memory and are not persisted.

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
