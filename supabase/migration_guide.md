# Supabase relational migration

The backend uses service-role PostgREST requests and applies authorization in the Node API. Direct `anon` and `authenticated` table access is revoked and row-level security is enabled. The service-role key must remain server-side.

## Existing `medicare_state` database

1. Back up the project using Supabase's normal backup facilities.
2. In SQL Editor, execute `migrations/001_backup_legacy_state.sql`. It copies the legacy JSONB row into `medicare_state_backup` without removing or changing `medicare_state`. If the legacy table does not exist, skip this step.
3. Execute `setup.sql` to create the relational tables, constraints, indexes, functions, triggers, and RLS, then request the PostgREST schema-cache reload. Do not execute both `schema.sql` and `setup.sql`; they contain the same complete schema.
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

For an existing relational 9.1 database that has not yet been updated with virtual consultations, execute `migrations/003_virtual_consultation.sql` after the base schema (and after migration 002 when needed). It creates the consultation, event-history, and reminder-preference tables, adds the non-destructive `presentation_demo` flag to payment intents, enables RLS, and grants access only to `service_role`. Run `verify.sql` in the SQL Editor to confirm the new tables, indexes, and RLS state. A fresh project using the current `setup.sql` does not need migration 003.

## Local JSON source

For an offline demonstration migration, use `--source=local`. The importer creates a timestamped copy beside the configured `DATA_FILE` before writing any database rows. `--dry-run` does not write to the database or create a backup.

## Fresh Supabase project

Execute `setup.sql`, optionally execute `seed.sql` for fictional department names, configure `.env`, then start the server. No data migration is needed. On an empty backend, the app initializes its existing fictional demo accounts and visits; `seed.sql` adds only department names and no passwords or patient records.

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
```
