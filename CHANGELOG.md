# Changelog

## 9.1.0

- Replaced the Supabase single-row JSONB application-state adapter with per-entity relational persistence and normalized tables.
- Added relational constraints, indexes, server-only RLS permissions, patient profiles, schedules, payment intents, reminders, prescriptions, and notification storage.
- Added an idempotent legacy-state importer with dry-run mode, conflict detection, local backups, and verification.
- Added Supabase environment template and migration / relationship documentation.
- Updated the Supabase persistence smoke tests to validate relational records and persistence after restart.
- Added the five-section Health Tracker with optional wellness check-ins, symptom logs, laboratory results, trends, searchable history, and patient-owned CRUD APIs.
- Added an additive Supabase migration for tracker data, opt-in shared summaries for assigned doctors, and in-app reminder preferences.
- Preserved clinical measurement entry and added API and browser regression coverage for ownership, same-day updates, sharing, and tracker history.
- Added the credential-free Medicare Academic Payment Simulator with fictional code verification, persisted `TEST-` payments, confirmed appointments, and clearly labelled printable receipts; authorized bKash credentials continue to use hosted sandbox checkout.
- Added scheduled Jitsi consultations with per-appointment random rooms, UTC scheduling, Dhaka-local countdowns, role/ownership and join-window checks, consultation history, reminders, and an explicitly gated short-notice presentation mode.

## 9.0.0

- Added Health Tracker custom date ranges, searchable measurement history, and CSV export.
- Expanded Medicine Reminder with schedule details, additional prescribed times, adherence/refill notices, and week/month calendar views.
- Updated doctor prescription pages to use asynchronous backend requests and authorized patient profile/health data.
- Added explicitly enabled official bKash sandbox Tokenized Checkout, hosted redirect/callback, execution and verification; local demo remains the default without configured credentials.
- Added printable verified payment receipts and a separate disabled Nagad adapter pending authorized API details.
- Strengthened calendar-date and reminder validation, and added regression coverage.
- Fixed Health Tracker initialization, doctor page API script ordering, and browser-test timing.
- Updated project documentation and package version for V9.

## 8.0.0

- Introduced the shared navigation, Health Tracker, demo telemedicine checkout, health reports, and backend/API regression tests.
