# CSE 309 Project Medicare V7
Academic demonstration. Use fictional records only; not production clinical software.

## Run
Node.js 18+; from project folder: `cd backend` then `npm start`. Open http://localhost:8000. No npm dependencies, SQL setup or Supabase credentials required. Persistent local database: `backend/data.json` (created automatically). Back up this file before upgrading or resetting. Sessions expire/restart with server.

## Demo login
All existing demo accounts use `Demo123!`: patient, sarah, rahman, hasan, nusrat, receptionist. Select matching role.

## Navigation
- Patient lands on Health Tracker; Medicine Reminder, Telemedicine, Prescriptions & History, Health Reports. No Overview/Settings.
- Doctor lands on Patient Queue & Prescriptions; Consultation Appointments and Schedule & Slots. Consultation details remain reachable within appointments, not a separate Clinical Care menu.
- Receptionist lands on Queue & Billing (Queue first, Billing tab for selected visit); Register Patient separately creates patient account without creating visit. Queue assignment selects registered patient, doctor, date and available time.

## Backend
Health measurements: authenticated GET/POST `/api/health/records`, GET/PUT/DELETE `/api/health/records/:id`, persisted per patient, optional BP metadata and numeric validation. Health reports use saved records. Telemedicine: doctor directory, date-specific slots, `/api/v5/checkout` demo payment with server-set fee, appointment state changes, `/api/v6/session?room=...` checks assigned role and open status. Consultation notes, prescriptions and patient-approved sharing use existing V4 endpoints. No real payment or live audio/video. Receptionist cannot edit online demo payment amounts. Registration `/api/v6/register` checks staff role and duplicate details. Local JSON remains the sole database; Supabase migration is not included or necessary.

## Tests
With a fresh demo database and server running, run `python tests/api_smoke.py`, `python tests/v5_smoke.py`, `python tests/v6_smoke.py` (requires Python requests). Tests write fictional records; run against an isolated copy. Existing API regression tests and V6 tests passed in development. Inline JS syntax checks passed. Browser smoke script updated for V6 (`pip install playwright`; `playwright install chromium`; `python tests/browser_smoke.py`). Browser navigation was blocked in development by ERR_BLOCKED_BY_ADMINISTRATOR; visual and full button testing remain unverified. Some original pages load Chart.js/Tailwind from CDN; internet required for those libraries. PDF uses browser Print/Save PDF.

## V7 changes
All active feature pages use one shared left sidebar (`navigation.js`, `legacy-nav.js`, `legacy-nav.css`). Mobile uses a collapsible left drawer; old portal entry routes redirect to the active workspace. Health Tracker is rebuilt with eight stored numeric measurements, BP metadata, per-metric cards, a dual-series BP chart, 1/7/30-day rolling windows, edit/delete and measurement history. Empty charts remain empty until records are saved. The patient portal has no separate Overview or Settings page.

Telemedicine accepts only demo bKash and Nagad. POST `/api/v7/payments` creates a server-priced checkout intent; POST `/api/v7/payments/:id` simulates success, decline or cancellation; GET `/api/v7/payments` returns the current patient's transaction history. Successful checkout revalidates the slot and links a transaction to an appointment. Repeat confirmation returns the same appointment; cancellation marks a simulated refund. No official provider integration, real money, wallet numbers, PIN or OTP. Provider merchant onboarding and authorized integration would be needed for real payments. JSON database is still local and for fictional demo data only.

V7 test run: existing API, V5 and V6 smoke tests passed, and `python tests/v7_smoke.py` passed for both wallet simulations. Frontend and backend syntax checked. Browser smoke attempt failed at initial navigation with ERR_BLOCKED_BY_ADMINISTRATOR; visual and full end-to-end interaction checks remain unverified. Doctor prescription legacy pages still use CDN Tailwind. Run tests on a clean separate copy; they create fictional records. No tested database is included in the archive.
