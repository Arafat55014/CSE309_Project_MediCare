# Supabase relational migration

The backend uses service-role PostgREST requests and applies authorization in the Node API. Direct `anon` and `authenticated` table access is revoked and row-level security is enabled. The service-role key must remain server-side.

## Existing `medicare_state` database

1. Back up the project using Supabase's normal backup facilities.
2. In SQL Editor, execute `migrations/001_backup_legacy_state.sql`. It copies the legacy JSONB row into `medicare_state_backup` without removing or changing `medicare_state`. If the legacy table does not exist, skip this step.
3. If this is a fresh project or the existing project has only legacy JSONB storage, execute `setup.sql` for the complete relational schema. For an existing earlier relational schema, apply only the missing numbered migrations in order: `002_daily_wellness_tracker.sql`, `003_virtual_consultation.sql`, `004_dynamic_qr_wallet.sql`, then `005_persistent_auth.sql`. Do not execute both `schema.sql` and `setup.sql`; they contain the same complete schema.
4. Configure the project-root `.env` using `.env.example`, then preview the remote migration:

   ```sh
   cd backend
   node migrate-json-to-supabase.js --source=supabase --dry-run
   ```

5. If the preview is correct, run:

   ```sh
   node migrate-json-to-supabase.js --source=supabase
   ```

The importer preserves the original state table and backup table. It inserts only missing records, rejects conflicting IDs, is safe to repeat after an interrupted run, and verifies that imported rows can be read back. Database foreign keys and unique constraints reject invalid relationships and duplicate appointment slots. Keep both legacy tables until you have manually checked application data and record totals.

If the project already has the previous 9.1 schema installed, apply `migrations/002_daily_wellness_tracker.sql` after its base schema to add wellness, symptom, laboratory-report, reminder-preference, and clinical-context fields. The current complete `setup.sql` already includes these definitions; do not separately apply migration 002 after it.

For an existing relational 9.1 database that has not yet been updated with virtual consultations, execute `migrations/003_virtual_consultation.sql` after the base schema (and after migration 002 when needed). It creates the consultation, event-history, and reminder-preference tables, adds the non-destructive `presentation_demo` flag to payment intents, enables RLS, and grants access only to `service_role`.

For an existing project with migrations 002 and 003 already installed, execute `migrations/004_dynamic_qr_wallet.sql`. It adds payment-session, virtual-wallet, and transaction tables plus service-role-only security-definer RPCs. The payment RPC locks the session and wallet while validating ownership, expiry, server-stored fee, available balance, and payment state; a successful deduction, transaction record, and appointment confirmation commit together. It does not drop or truncate tables or modify existing appointment/payment rows. It enables RLS, restricts table access to `service_role`, and notifies PostgREST to reload its schema cache. After the migration, run `verify.sql` in the SQL Editor to inspect the consultation and QR-wallet tables, indexes, and RLS state.

For an existing relational project with migrations 002–004 installed, execute `migrations/005_persistent_auth.sql`. It adds a service-role-only RPC that atomically creates a patient user, patient profile, and hashed bearer-session record. Authentication lookups and session validation then query the current `users` and `sessions` rows instead of relying on a Vercel instance's in-memory snapshot. The migration does not modify or delete existing users or sessions.

Do not apply incremental migrations after the current complete `setup.sql`; a fresh project needs only `setup.sql`.

## Local JSON source

For an offline demonstration migration, use `--source=local`. The importer creates a timestamped copy beside the configured `DATA_FILE` before writing any database rows. `--dry-run` does not write to the database or create a backup.

## Fresh Supabase project

Execute `setup.sql`, optionally execute `seed.sql` for fictional department names, configure `.env`, then start the server. No data migration is needed. On an empty backend, the app initializes its existing fictional demo accounts and visits; `seed.sql` adds only department names and no passwords or patient records. A patient's virtual wallet is initialized to BDT 5,000 of non-redeemable fictional credits when first used.

## Rollback

The importer never drops, truncates, or modifies `medicare_state` or `medicare_state_backup`. To stop using the relational backend, set `DATABASE_PROVIDER=local` for an offline demo, or restore the project backup. Do not delete relational tables or the legacy backup until the migration is verified and a separate rollback plan has been approved.

## Relationship outline

- `users` has one optional patient profile, doctor account, or receptionist profile.
- `doctors` reference their user account; appointments reference doctors and optionally patients.
- Health records, sharing settings, reminders, sessions, notifications, and payment intents reference their owner.
- Prescriptions reference appointments, patients, and doctors; medicine and investigation rows are children of prescriptions.
- Reminder times and adherence logs are children of medicine reminders.
- Doctor slots are unique by doctor/date/time. Active appointments are unique by doctor/date/time.
- Messages reference their appointment.
- A consultation is unique per telemedicine appointment; its Jitsi room identifier is unique and room URLs are released only through authorized, time-checked API calls.
- Consultation events retain schedule and status history; reminder preferences belong to the authenticated user.
- A payment session references one appointment and one payment intent; its random payment token is stored only as a SHA-256 hash.
- Each patient has at most one demo wallet. Wallet transactions reference the wallet, payment session, and appointment where applicable; database row locks prevent duplicate or concurrent deductions.

```mermaid
erDiagram
    USERS ||--o| PATIENTS : profile
    USERS ||--o| DOCTORS : account
    USERS ||--o| RECEPTIONISTS : account
    PATIENTS ||--o{ APPOINTMENTS : books
    DOCTORS ||--o{ APPOINTMENTS : attends
    APPOINTMENTS ||--o| PRESCRIPTIONS : has
    APPOINTMENTS ||--o| CONSULTATIONS : schedules
    CONSULTATIONS ||--o{ CONSULTATION_EVENTS : records
    USERS ||--o| CONSULTATION_REMINDER_PREFERENCES : configures
    PRESCRIPTIONS ||--o{ PRESCRIPTION_ITEMS : contains
    PRESCRIPTIONS ||--o{ PRESCRIPTION_TESTS : requests
    PATIENTS ||--o{ HEALTH_RECORDS : owns
    PATIENTS ||--o{ MEDICINE_REMINDERS : manages
    MEDICINE_REMINDERS ||--o{ MEDICINE_REMINDER_TIMES : schedules
    MEDICINE_REMINDERS ||--o{ MEDICINE_LOGS : records
    DOCTORS ||--o{ DOCTOR_SLOTS : opens
    USERS ||--o{ SESSIONS : authenticates
    USERS ||--o{ NOTIFICATIONS : receives
    APPOINTMENTS ||--o{ CONSULTATION_MESSAGES : contains
    USERS ||--o{ PAYMENT_INTENTS : pays
    APPOINTMENTS ||--o{ PAYMENT_SESSIONS : authorizes
    PAYMENT_INTENTS ||--o| PAYMENT_SESSIONS : backs
    USERS ||--o| DEMO_WALLETS : owns
    DEMO_WALLETS ||--o{ DEMO_WALLET_TRANSACTIONS : records
    PAYMENT_SESSIONS ||--o| DEMO_WALLET_TRANSACTIONS : settles
```
