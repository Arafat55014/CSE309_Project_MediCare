create extension if not exists pgcrypto;

create table if not exists public.departments (
    id text primary key,
    name text not null unique,
    description text,
    active boolean not null default true,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create table if not exists public.users (
    id text primary key,
    username text not null unique,
    role text not null check (role in ('patient', 'doctor', 'receptionist', 'admin')),
    full_name text not null check (length(trim(full_name)) > 0),
    password_hash text not null,
    email text,
    phone text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);
create unique index if not exists users_email_normalized_uq
    on public.users (lower(email)) where email is not null;
create unique index if not exists users_phone_uq
    on public.users (
        (
            case
                when left(regexp_replace(phone, '[^0-9]', '', 'g'), 3) = '880'
                    then '0' || substr(regexp_replace(phone, '[^0-9]', '', 'g'), 4)
                else regexp_replace(phone, '[^0-9]', '', 'g')
            end
        )
    ) where phone is not null and phone <> '';

create table if not exists public.patients (
    user_id text primary key references public.users(id) on delete cascade,
    mrn text unique,
    age smallint check (age between 0 and 130),
    gender text,
    blood_group text,
    allergies text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create table if not exists public.doctors (
    id text primary key,
    user_id text not null unique references public.users(id) on delete restrict,
    full_name text not null,
    specialty text not null,
    department_name text not null,
    qualification text,
    experience_years smallint check (experience_years >= 0),
    consultation_fee numeric(12, 2) not null default 0 check (consultation_fee >= 0),
    availability text not null default 'Available' check (availability in ('Available', 'Unavailable')),
    active boolean not null default true,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);
create index if not exists doctors_specialty_idx on public.doctors (lower(specialty), active);

create table if not exists public.receptionists (
    user_id text primary key references public.users(id) on delete cascade,
    employee_number text unique,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create table if not exists public.sessions (
    token text primary key,
    user_id text not null references public.users(id) on delete cascade,
    expires_at timestamptz not null,
    created_at timestamptz not null default now()
);
create index if not exists sessions_user_expiry_idx on public.sessions (user_id, expires_at);

create or replace function public.register_patient_account(
    p_user_id text,
    p_username text,
    p_full_name text,
    p_password_hash text,
    p_email text,
    p_phone text,
    p_mrn text,
    p_age smallint,
    p_gender text,
    p_blood_group text,
    p_allergies text,
    p_session_token text,
    p_session_expires_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    user_row public.users%rowtype;
begin
    if p_user_id is null or p_user_id = ''
        or p_username is null or p_username <> lower(btrim(p_username))
        or p_email is null or p_email <> lower(btrim(p_email))
        or p_username <> p_email
        or p_full_name is null or length(btrim(p_full_name)) = 0
        or p_password_hash is null or p_password_hash = ''
        or p_mrn is null or p_mrn = ''
        or p_session_token is null or p_session_token !~ '^[0-9a-f]{64}$'
        or p_session_expires_at <= now()
        or p_session_expires_at > now() + interval '8 hours 1 minute'
    then
        raise exception 'Invalid patient account registration payload' using errcode = '22023';
    end if;

    insert into public.users (id, username, role, full_name, password_hash, email, phone)
    values (p_user_id, p_username, 'patient', btrim(p_full_name), p_password_hash, p_email, nullif(p_phone, ''))
    returning * into user_row;

    insert into public.patients (user_id, mrn, age, gender, blood_group, allergies)
    values (p_user_id, p_mrn, p_age, nullif(p_gender, ''), nullif(p_blood_group, ''), nullif(p_allergies, ''));

    insert into public.sessions (token, user_id, expires_at)
    values (p_session_token, p_user_id, p_session_expires_at);

    return jsonb_build_object(
        'user_id', user_row.id,
        'patient_user_id', p_user_id,
        'session_created', true
    );
end;
$$;

revoke all on function public.register_patient_account(text, text, text, text, text, text, text, smallint, text, text, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.register_patient_account(text, text, text, text, text, text, text, smallint, text, text, text, text, timestamptz) to service_role;

create table if not exists public.appointments (
    unique_id text primary key,
    patient_id text references public.users(id) on delete set null,
    patient_account text,
    patient_name text not null,
    doctor_id text not null references public.doctors(id) on delete restrict,
    doctor_name text not null,
    department text,
    appointment_date date,
    start_time time,
    status text not null default 'Waiting'
        check (status in ('Waiting', 'Confirmed', 'In-Consultation', 'Completed', 'Cancelled')),
    consultation_mode text not null default 'in-person'
        check (consultation_mode in ('in-person', 'telemedicine')),
    room_code text unique,
    demo_video_room text,
    complaints text,
    amount numeric(12, 2) check (amount >= 0),
    payment_status text not null default 'Unpaid',
    payment_mode text,
    payment_method text,
    transaction_id text unique,
    provider_payment_id text,
    paid_at timestamptz,
    consultation_notes text,
    prescription_state text check (prescription_state in ('Draft', 'Final')),
    diagnosis text[] not null default '{}',
    prescription_complaints text,
    advices text[] not null default '{}',
    followup text,
    prescription_date date,
    prescribed_by text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);
create index if not exists appointments_patient_date_idx on public.appointments (patient_id, appointment_date desc);
create index if not exists appointments_doctor_date_idx on public.appointments (doctor_id, appointment_date, start_time);
create index if not exists appointments_status_idx on public.appointments (status, appointment_date);
create unique index if not exists appointments_active_slot_uq
    on public.appointments (doctor_id, appointment_date, start_time)
    where status <> 'Cancelled' and appointment_date is not null and start_time is not null;

create table if not exists public.consultations (
    id text primary key,
    appointment_id text not null unique references public.appointments(unique_id) on delete cascade,
    patient_id text not null references public.users(id) on delete cascade,
    doctor_id text not null references public.doctors(id) on delete restrict,
    meeting_provider text not null default 'jitsi' check (meeting_provider = 'jitsi'),
    meeting_room_id text not null unique,
    meeting_url text not null,
    scheduled_at timestamptz not null,
    scheduled_end_at timestamptz not null,
    duration_minutes smallint not null default 30 check (duration_minutes between 1 and 240),
    consultation_status text not null default 'Scheduled'
        check (consultation_status in ('Scheduled', 'Waiting', 'In Progress', 'Completed', 'Cancelled', 'Rescheduled', 'Missed')),
    doctor_joined_at timestamptz,
    patient_joined_at timestamptz,
    started_at timestamptz,
    ended_at timestamptz,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    check (scheduled_end_at > scheduled_at),
    check (ended_at is null or started_at is not null)
);
create index if not exists consultations_patient_schedule_idx
    on public.consultations (patient_id, scheduled_at desc);
create index if not exists consultations_doctor_schedule_idx
    on public.consultations (doctor_id, scheduled_at desc);
create index if not exists consultations_status_schedule_idx
    on public.consultations (consultation_status, scheduled_at);

create table if not exists public.consultation_events (
    id text primary key,
    consultation_id text not null references public.consultations(id) on delete cascade,
    appointment_id text not null references public.appointments(unique_id) on delete cascade,
    actor_id text references public.users(id) on delete set null,
    event_type text not null
        check (event_type in ('Scheduled', 'Waiting', 'Started', 'Completed', 'Cancelled', 'Rescheduled', 'Missed', 'Patient Joined', 'Doctor Joined')),
    previous_scheduled_at timestamptz,
    scheduled_at timestamptz,
    created_at timestamptz not null default now()
);
create index if not exists consultation_events_appointment_idx
    on public.consultation_events (appointment_id, created_at desc);

create table if not exists public.consultation_reminder_preferences (
    user_id text primary key references public.users(id) on delete cascade,
    enabled boolean not null default true,
    reminder_minutes smallint not null default 30 check (reminder_minutes between 5 and 1440),
    updated_at timestamptz not null default now()
);

create table if not exists public.prescriptions (
    id text primary key,
    appointment_id text not null unique references public.appointments(unique_id) on delete cascade,
    patient_id text references public.users(id) on delete set null,
    doctor_id text not null references public.doctors(id) on delete restrict,
    state text not null check (state in ('Draft', 'Final')),
    medical_history text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);
create index if not exists prescriptions_patient_idx on public.prescriptions (patient_id, created_at desc);

create table if not exists public.prescription_items (
    id text primary key,
    prescription_id text not null references public.prescriptions(id) on delete cascade,
    item_index integer not null check (item_index >= 0),
    name text not null check (length(trim(name)) > 0),
    strength text,
    dosage text,
    frequency text,
    duration text,
    instructions text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (prescription_id, item_index)
);

create table if not exists public.medicine_catalog (
    id uuid primary key default gen_random_uuid(),
    name text not null unique,
    form text,
    active boolean not null default true,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create table if not exists public.investigation_catalog (
    id uuid primary key default gen_random_uuid(),
    name text not null unique,
    description text,
    active boolean not null default true,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create table if not exists public.prescription_tests (
    id text primary key,
    prescription_id text not null references public.prescriptions(id) on delete cascade,
    item_index integer not null check (item_index >= 0),
    name text not null check (length(trim(name)) > 0),
    instructions text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (prescription_id, item_index)
);

create table if not exists public.health_records (
    id text primary key,
    patient_id text not null references public.users(id) on delete cascade,
    measured_at timestamptz not null,
    systolic_bp numeric(6, 2) check (systolic_bp between 1 and 400),
    diastolic_bp numeric(6, 2) check (diastolic_bp between 1 and 400),
    pulse_bpm numeric(6, 2) check (pulse_bpm between 1 and 400),
    glucose_mgdl numeric(8, 2) check (glucose_mgdl between 1 and 2000),
    spo2_pct numeric(5, 2) check (spo2_pct between 1 and 100),
    temperature_c numeric(5, 2) check (temperature_c between 20 and 50),
    height_cm numeric(6, 2) check (height_cm between 1 and 300),
    weight_kg numeric(7, 2) check (weight_kg between 0.1 and 1000),
    bp_arm text check (bp_arm in ('Left', 'Right', 'Not specified')),
    bp_position text check (bp_position in ('Seated', 'Standing', 'Lying', 'Not specified')),
    bp_device text check (bp_device in ('Upper-arm cuff', 'Wrist cuff', 'Manual cuff', 'Not specified')),
    measurement_source text check (measurement_source in ('Home', 'Hospital', 'Diagnostic Center', 'Wearable Device', 'Not specified')),
    glucose_context text check (glucose_context in ('Fasting', 'Before meal', 'After meal', 'Random', 'Bedtime', 'Not specified')),
    heart_rate_context text check (heart_rate_context in ('Resting', 'After physical activity', 'Not specified')),
    temperature_site text check (temperature_site in ('Oral', 'Forehead', 'Underarm', 'Ear', 'Not specified')),
    context text,
    notes text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    check ((systolic_bp is null) = (diastolic_bp is null)),
    check (systolic_bp is null or systolic_bp > diastolic_bp),
    check (num_nonnulls(systolic_bp, diastolic_bp, pulse_bpm, glucose_mgdl, spo2_pct, temperature_c, height_cm, weight_kg) > 0)
);
create index if not exists health_records_patient_measured_idx on public.health_records (patient_id, measured_at desc);

create table if not exists public.daily_wellness_logs (
    id text primary key,
    patient_id text not null references public.users(id) on delete cascade,
    log_date date not null,
    sleep_minutes smallint check (sleep_minutes between 0 and 1440),
    sleep_quality text check (sleep_quality in ('Poor', 'Fair', 'Good', 'Very Good')),
    water_amount numeric(10, 2) check (water_amount >= 0),
    water_unit text check (water_unit in ('glasses', 'litres')),
    activity_type text check (activity_type in ('Walking', 'Cycling', 'Exercise', 'Rest', 'Other')),
    activity_minutes smallint check (activity_minutes between 0 and 1440),
    mood text check (mood in ('Happy', 'Calm', 'Neutral', 'Sad', 'Stressed')),
    energy_level text check (energy_level in ('Low', 'Moderate', 'High')),
    stress_level text check (stress_level in ('Low', 'Moderate', 'High')),
    appetite text check (appetite in ('Reduced', 'Usual', 'Increased')),
    general_health text check (general_health in ('Feeling well', 'Mild discomfort', 'Unwell')),
    notes text check (length(notes) <= 2000),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (patient_id, log_date),
    check ((water_amount is null) = (water_unit is null))
);
create index if not exists daily_wellness_patient_date_idx
    on public.daily_wellness_logs (patient_id, log_date desc);

create table if not exists public.symptom_logs (
    id text primary key,
    patient_id text not null references public.users(id) on delete cascade,
    wellness_log_id text references public.daily_wellness_logs(id) on delete set null,
    symptom_name text not null check (symptom_name in (
        'Headache', 'Fever', 'Cough', 'Sore throat', 'Fatigue', 'Dizziness',
        'Nausea', 'Body ache', 'Stomach discomfort', 'Runny nose', 'Other', 'No symptoms'
    )),
    other_symptom text check (length(other_symptom) <= 120),
    severity text check (severity in ('Mild', 'Moderate', 'Severe')),
    onset_date date,
    notes text check (length(notes) <= 1000),
    created_at timestamptz not null default now()
);
create index if not exists symptom_logs_patient_created_idx
    on public.symptom_logs (patient_id, created_at desc);
create index if not exists symptom_logs_wellness_idx
    on public.symptom_logs (wellness_log_id);

create table if not exists public.lab_reports (
    id text primary key,
    patient_id text not null references public.users(id) on delete cascade,
    test_name text not null check (length(trim(test_name)) between 1 and 120),
    result_value text not null check (length(trim(result_value)) between 1 and 120),
    result_unit text check (length(result_unit) <= 40),
    reported_reference_range text check (length(reported_reference_range) <= 160),
    test_date date not null,
    measurement_source text check (length(measurement_source) <= 160),
    notes text check (length(notes) <= 1500),
    attachment_path text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);
create index if not exists lab_reports_patient_date_idx
    on public.lab_reports (patient_id, test_date desc);

create table if not exists public.wellness_reminder_preferences (
    patient_id text primary key references public.users(id) on delete cascade,
    enabled boolean not null default false,
    reminder_time time not null default '20:00',
    timezone text not null default 'UTC' check (length(timezone) between 1 and 80),
    last_notified_date date,
    updated_at timestamptz not null default now(),
    check (reminder_time >= time '00:00' and reminder_time < time '24:00')
);

create table if not exists public.health_record_shares (
    patient_id text primary key references public.users(id) on delete cascade,
    enabled boolean not null default false,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create table if not exists public.medicine_reminders (
    id text primary key,
    patient_id text not null references public.users(id) on delete cascade,
    name text not null check (length(trim(name)) > 0),
    medicine_type text,
    strength text,
    dosage text not null,
    start_date date not null,
    end_date date not null,
    meal_instruction text,
    instructions text,
    notes text,
    remaining_stock integer check (remaining_stock >= 0),
    last_notified date,
    source_appointment_id text references public.appointments(unique_id) on delete set null,
    source_index integer check (source_index >= 0),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    check (end_date >= start_date)
);
create index if not exists medicine_reminders_patient_dates_idx on public.medicine_reminders (patient_id, start_date, end_date);
create unique index if not exists medicine_reminders_import_uq
    on public.medicine_reminders (patient_id, source_appointment_id, source_index)
    where source_appointment_id is not null;

create table if not exists public.medicine_reminder_times (
    id text primary key,
    reminder_id text not null references public.medicine_reminders(id) on delete cascade,
    reminder_time time not null,
    unique (reminder_id, reminder_time)
);

create table if not exists public.medicine_logs (
    id text primary key,
    reminder_id text not null references public.medicine_reminders(id) on delete cascade,
    logged_date date not null,
    reminder_time time not null,
    status text not null check (status in ('taken', 'missed', 'skipped')),
    notes text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (reminder_id, logged_date, reminder_time)
);
create index if not exists medicine_logs_history_idx on public.medicine_logs (reminder_id, logged_date desc);

create table if not exists public.doctor_slots (
    id text primary key,
    doctor_id text not null references public.doctors(id) on delete cascade,
    slot_date date not null,
    start_time time not null,
    end_time time,
    available boolean not null default true,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (doctor_id, slot_date, start_time),
    check (end_time is null or end_time > start_time)
);
create index if not exists doctor_slots_date_idx on public.doctor_slots (doctor_id, slot_date, available);

create table if not exists public.payment_intents (
    id text primary key,
    patient_id text not null references public.users(id) on delete restrict,
    doctor_id text not null references public.doctors(id) on delete restrict,
    appointment_id text references public.appointments(unique_id) on delete set null,
    appointment_date date not null,
    start_time time not null,
    complaints text,
    method text not null check (method in ('Demo bKash', 'Demo Nagad', 'bKash', 'Nagad')),
    provider_id text not null,
    mode text not null check (mode in ('demo', 'sandbox')),
    amount numeric(12, 2) not null check (amount > 0),
    status text not null check (status in ('Pending', 'Paid', 'PaidUnbooked', 'Failed', 'Cancelled', 'Expired', 'Refunded')),
    invoice_number text unique,
    transaction_id text unique,
    provider_payment_id text unique,
    checkout_url text,
    provider_status text,
    failure_reason text,
    presentation_demo boolean not null default false,
    created_at timestamptz not null default now(),
    expires_at timestamptz not null,
    paid_at timestamptz,
    updated_at timestamptz not null default now()
);
create index if not exists payment_intents_patient_created_idx on public.payment_intents (patient_id, created_at desc);
create index if not exists payment_intents_slot_status_idx on public.payment_intents (doctor_id, appointment_date, start_time, status);
create unique index if not exists payment_intents_pending_slot_uq
    on public.payment_intents (doctor_id, appointment_date, start_time)
    where status = 'Pending';

create table if not exists public.payment_sessions (
    id text primary key,
    appointment_id text not null references public.appointments(unique_id) on delete cascade,
    patient_id text not null references public.users(id) on delete restrict,
    payment_intent_id text not null unique references public.payment_intents(id) on delete restrict,
    amount numeric(12, 2) not null check (amount > 0),
    token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
    payment_reference text not null unique,
    status text not null default 'Pending'
        check (status in ('Pending', 'Completed', 'Failed', 'Cancelled', 'Expired')),
    expires_at timestamptz not null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    completed_at timestamptz,
    transaction_id text unique
);
create index if not exists payment_sessions_patient_created_idx
    on public.payment_sessions (patient_id, created_at desc);
create index if not exists payment_sessions_expiry_idx
    on public.payment_sessions (status, expires_at);
create unique index if not exists payment_sessions_pending_appointment_uq
    on public.payment_sessions (appointment_id)
    where status = 'Pending';

create table if not exists public.demo_wallets (
    id text primary key,
    user_id text not null unique references public.users(id) on delete cascade,
    virtual_balance numeric(12, 2) not null default 5000.00 check (virtual_balance >= 0),
    currency text not null default 'BDT' check (currency = 'BDT'),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create table if not exists public.demo_wallet_transactions (
    id text primary key,
    wallet_id text not null references public.demo_wallets(id) on delete restrict,
    payment_session_id text unique references public.payment_sessions(id) on delete restrict,
    appointment_id text references public.appointments(unique_id) on delete set null,
    transaction_reference text not null unique,
    transaction_type text not null check (transaction_type in ('payment', 'admin_reset')),
    amount numeric(12, 2) not null check (amount >= 0),
    balance_before numeric(12, 2) not null check (balance_before >= 0),
    balance_after numeric(12, 2) not null check (balance_after >= 0),
    status text not null check (status in ('Completed', 'Failed')),
    created_at timestamptz not null default now(),
    check (
        (transaction_type = 'payment' and amount > 0 and payment_session_id is not null)
        or (transaction_type = 'admin_reset' and payment_session_id is null)
    )
);
create index if not exists demo_wallet_transactions_wallet_history_idx
    on public.demo_wallet_transactions (wallet_id, created_at desc);

create table if not exists public.notifications (
    id text primary key,
    recipient_id text not null references public.users(id) on delete cascade,
    message text not null,
    read boolean not null default false,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);
create index if not exists notifications_recipient_unread_idx on public.notifications (recipient_id, read, created_at desc);

create table if not exists public.doctor_catalogs (
    doctor_id text primary key references public.doctors(id) on delete cascade,
    groups jsonb not null default '{}'::jsonb,
    updated_at timestamptz not null default now()
);

create table if not exists public.consultation_messages (
    id text primary key,
    appointment_id text not null references public.appointments(unique_id) on delete cascade,
    sender_name text not null,
    message text not null check (length(trim(message)) > 0),
    created_at timestamptz not null default now()
);
create index if not exists consultation_messages_appointment_idx on public.consultation_messages (appointment_id, created_at);

create or replace function public.create_demo_qr_payment(
    p_appointment_id text,
    p_payment_intent_id text,
    p_session_id text,
    p_patient_id text,
    p_doctor_id text,
    p_appointment_date date,
    p_start_time time,
    p_expires_at timestamptz,
    p_token_hash text,
    p_payment_reference text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    patient_row public.users%rowtype;
    doctor_row public.doctors%rowtype;
    wallet_id text;
    fee numeric(12, 2);
begin
    select * into patient_row from public.users where id = p_patient_id and role = 'patient';
    if not found then return jsonb_build_object('status', 'invalid_patient'); end if;
    select * into doctor_row from public.doctors where id = p_doctor_id and active and availability = 'Available';
    if not found then return jsonb_build_object('status', 'doctor_unavailable'); end if;
    fee := doctor_row.consultation_fee;
    if fee <= 0 then return jsonb_build_object('status', 'invalid_fee'); end if;
    if p_expires_at <= now() or p_expires_at > now() + interval '5 minutes 10 seconds'
       or p_token_hash !~ '^[0-9a-f]{64}$' then
        return jsonb_build_object('status', 'invalid_session');
    end if;

    insert into public.appointments (
        unique_id, patient_id, patient_account, patient_name, doctor_id, doctor_name,
        department, appointment_date, start_time, status, consultation_mode,
        complaints, amount, payment_status, payment_mode, payment_method
    ) values (
        p_appointment_id, patient_row.id, patient_row.username, patient_row.full_name, doctor_row.id, doctor_row.full_name,
        doctor_row.specialty, p_appointment_date, p_start_time, 'Waiting', 'telemedicine',
        null, fee, 'Pending', 'Demo Wallet', 'Medicare QR Demo Wallet'
    );
    insert into public.payment_intents (
        id, patient_id, doctor_id, appointment_id, appointment_date, start_time,
        method, provider_id, mode, amount, status, created_at, expires_at
    ) values (
        p_payment_intent_id, patient_row.id, doctor_row.id, p_appointment_id, p_appointment_date, p_start_time,
        'Demo bKash', 'demo-wallet', 'demo', fee, 'Pending', now(), p_expires_at
    );
    insert into public.payment_sessions (
        id, appointment_id, patient_id, payment_intent_id, amount,
        token_hash, payment_reference, status, expires_at
    ) values (
        p_session_id, p_appointment_id, patient_row.id, p_payment_intent_id, fee,
        p_token_hash, p_payment_reference, 'Pending', p_expires_at
    );
    wallet_id := 'wallet:' || patient_row.id;
    insert into public.demo_wallets (id, user_id, virtual_balance, currency)
    values (wallet_id, patient_row.id, 5000.00, 'BDT')
    on conflict (user_id) do nothing;

    return jsonb_build_object(
        'status', 'created',
        'amount', fee,
        'doctor_name', doctor_row.full_name,
        'appointment_id', p_appointment_id,
        'payment_intent_id', p_payment_intent_id,
        'session_id', p_session_id,
        'expires_at', p_expires_at
    );
end;
$$;

create or replace function public.ensure_demo_wallet(p_wallet_id text, p_user_id text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    wallet_row public.demo_wallets%rowtype;
begin
    if not exists (select 1 from public.users where id = p_user_id and role = 'patient') then
        raise exception 'Demo wallets are available only to patient accounts';
    end if;

    insert into public.demo_wallets (id, user_id, virtual_balance, currency)
    values (p_wallet_id, p_user_id, 5000.00, 'BDT')
    on conflict (user_id) do nothing;

    select * into wallet_row from public.demo_wallets where user_id = p_user_id;
    return to_jsonb(wallet_row);
end;
$$;

create or replace function public.regenerate_demo_qr_payment(
    p_old_session_id text,
    p_patient_id text,
    p_payment_intent_id text,
    p_session_id text,
    p_token_hash text,
    p_payment_reference text,
    p_expires_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    old_session public.payment_sessions%rowtype;
    appointment_row public.appointments%rowtype;
    doctor_row public.doctors%rowtype;
begin
    select * into old_session
    from public.payment_sessions
    where id = p_old_session_id
    for update;
    if not found or old_session.patient_id <> p_patient_id then
        return jsonb_build_object('status', 'not_found');
    end if;
    if old_session.status not in ('Expired', 'Failed') then
        return jsonb_build_object('status', 'not_regenerable');
    end if;
    select * into appointment_row
    from public.appointments
    where unique_id = old_session.appointment_id
    for update;
    if not found or appointment_row.patient_id <> p_patient_id
       or appointment_row.status <> 'Waiting'
       or appointment_row.consultation_mode <> 'telemedicine'
       or appointment_row.payment_mode <> 'Demo Wallet'
       or appointment_row.amount <> old_session.amount then
        return jsonb_build_object('status', 'appointment_not_regenerable');
    end if;
    select * into doctor_row from public.doctors where id = appointment_row.doctor_id and active;
    if not found then return jsonb_build_object('status', 'doctor_unavailable'); end if;
    if p_expires_at <= now() or p_expires_at > now() + interval '5 minutes 10 seconds'
       or p_token_hash !~ '^[0-9a-f]{64}$' then
        return jsonb_build_object('status', 'invalid_session');
    end if;

    insert into public.payment_intents (
        id, patient_id, doctor_id, appointment_id, appointment_date, start_time,
        method, provider_id, mode, amount, status, created_at, expires_at
    ) values (
        p_payment_intent_id, appointment_row.patient_id, appointment_row.doctor_id,
        appointment_row.unique_id, appointment_row.appointment_date, appointment_row.start_time,
        'Demo bKash', 'demo-wallet', 'demo', old_session.amount, 'Pending', now(), p_expires_at
    );
    insert into public.payment_sessions (
        id, appointment_id, patient_id, payment_intent_id, amount,
        token_hash, payment_reference, status, expires_at
    ) values (
        p_session_id, appointment_row.unique_id, p_patient_id, p_payment_intent_id,
        old_session.amount, p_token_hash, p_payment_reference, 'Pending', p_expires_at
    );
    update public.appointments set payment_status = 'Pending', updated_at = now()
    where unique_id = appointment_row.unique_id;
    return jsonb_build_object(
        'status', 'created',
        'amount', old_session.amount,
        'appointment_id', appointment_row.unique_id,
        'payment_intent_id', p_payment_intent_id,
        'session_id', p_session_id,
        'expires_at', p_expires_at
    );
end;
$$;

create or replace function public.complete_demo_qr_payment(
    p_session_id text,
    p_token_hash text,
    p_patient_id text,
    p_transaction_id text,
    p_failure_reference text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    payment_row public.payment_sessions%rowtype;
    intent_row public.payment_intents%rowtype;
    appointment_row public.appointments%rowtype;
    wallet_row public.demo_wallets%rowtype;
    now_at timestamptz := clock_timestamp();
begin
    select * into payment_row
    from public.payment_sessions
    where id = p_session_id and token_hash = p_token_hash
    for update;
    if not found then
        return jsonb_build_object('status', 'not_found');
    end if;
    if payment_row.patient_id <> p_patient_id then
        return jsonb_build_object('status', 'forbidden');
    end if;
    if payment_row.status = 'Completed' then
        select * into wallet_row from public.demo_wallets where user_id = p_patient_id;
        return jsonb_build_object(
            'status', 'Completed',
            'transaction_id', payment_row.transaction_id,
            'balance', wallet_row.virtual_balance
        );
    end if;
    if payment_row.status <> 'Pending' then
        return jsonb_build_object('status', payment_row.status);
    end if;
    if payment_row.expires_at <= now_at then
        update public.payment_sessions set status = 'Expired', updated_at = now_at where id = payment_row.id;
        update public.payment_intents set status = 'Expired', updated_at = now_at where id = payment_row.payment_intent_id;
        update public.appointments set payment_status = 'Expired', updated_at = now_at where unique_id = payment_row.appointment_id;
        return jsonb_build_object('status', 'Expired');
    end if;

    select * into appointment_row
    from public.appointments
    where unique_id = payment_row.appointment_id
    for update;
    select * into intent_row
    from public.payment_intents
    where id = payment_row.payment_intent_id
    for update;
    if not found
       or appointment_row.patient_id <> p_patient_id
       or appointment_row.status <> 'Waiting'
       or appointment_row.consultation_mode <> 'telemedicine'
       or appointment_row.payment_mode <> 'Demo Wallet'
       or appointment_row.payment_status not in ('Pending', 'Expired', 'Failed')
       or appointment_row.amount <> payment_row.amount
       or appointment_row.transaction_id is not null
       or intent_row.amount <> payment_row.amount
       or intent_row.provider_id <> 'demo-wallet'
       or intent_row.mode <> 'demo'
       or intent_row.status <> 'Pending' then
        return jsonb_build_object('status', 'integrity_error');
    end if;

    select * into wallet_row
    from public.demo_wallets
    where user_id = p_patient_id
    for update;
    if not found then
        return jsonb_build_object('status', 'wallet_missing');
    end if;
    if wallet_row.virtual_balance < payment_row.amount then
        update public.payment_sessions set status = 'Failed', updated_at = now_at where id = payment_row.id;
        update public.payment_intents set status = 'Failed', failure_reason = 'Insufficient demo wallet balance', updated_at = now_at
        where id = payment_row.payment_intent_id;
        update public.appointments set payment_status = 'Failed', updated_at = now_at where unique_id = payment_row.appointment_id;
        insert into public.demo_wallet_transactions (
            id, wallet_id, payment_session_id, appointment_id, transaction_reference,
            transaction_type, amount, balance_before, balance_after, status
        ) values (
            p_failure_reference, wallet_row.id, payment_row.id, payment_row.appointment_id,
            p_failure_reference, 'payment', payment_row.amount,
            wallet_row.virtual_balance, wallet_row.virtual_balance, 'Failed'
        );
        return jsonb_build_object(
            'status', 'insufficient_balance',
            'balance', wallet_row.virtual_balance,
            'amount', payment_row.amount
        );
    end if;

    update public.demo_wallets
    set virtual_balance = virtual_balance - payment_row.amount, updated_at = now_at
    where id = wallet_row.id
    returning * into wallet_row;

    insert into public.demo_wallet_transactions (
        id, wallet_id, payment_session_id, appointment_id, transaction_reference,
        transaction_type, amount, balance_before, balance_after, status
    ) values (
        p_transaction_id, wallet_row.id, payment_row.id, payment_row.appointment_id,
        p_transaction_id, 'payment', payment_row.amount,
        wallet_row.virtual_balance + payment_row.amount, wallet_row.virtual_balance, 'Completed'
    );
    update public.payment_sessions
    set status = 'Completed', completed_at = now_at, transaction_id = p_transaction_id, updated_at = now_at
    where id = payment_row.id;
    update public.payment_intents
    set status = 'Paid', transaction_id = p_transaction_id, paid_at = now_at, updated_at = now_at
    where id = payment_row.payment_intent_id;
    update public.appointments
    set status = 'Confirmed',
        payment_status = 'Paid',
        payment_mode = 'Demo Wallet',
        payment_method = 'Medicare QR Demo Wallet',
        transaction_id = p_transaction_id,
        paid_at = now_at,
        updated_at = now_at
    where unique_id = payment_row.appointment_id;

    return jsonb_build_object(
        'status', 'Completed',
        'transaction_id', p_transaction_id,
        'balance', wallet_row.virtual_balance
    );
end;
$$;

create or replace function public.cancel_demo_qr_payment(
    p_session_id text,
    p_patient_id text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    payment_row public.payment_sessions%rowtype;
    now_at timestamptz := clock_timestamp();
begin
    select * into payment_row from public.payment_sessions where id = p_session_id for update;
    if not found then return jsonb_build_object('status', 'not_found'); end if;
    if payment_row.patient_id <> p_patient_id then return jsonb_build_object('status', 'forbidden'); end if;
    if payment_row.status <> 'Pending' then return jsonb_build_object('status', payment_row.status); end if;

    update public.payment_sessions set status = 'Cancelled', updated_at = now_at where id = payment_row.id;
    update public.payment_intents set status = 'Cancelled', updated_at = now_at where id = payment_row.payment_intent_id;
    update public.appointments
    set status = 'Cancelled', payment_status = 'Cancelled', updated_at = now_at
    where unique_id = payment_row.appointment_id and status = 'Waiting';
    return jsonb_build_object('status', 'Cancelled');
end;
$$;

create or replace function public.expire_demo_qr_payment(
    p_session_id text,
    p_patient_id text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    payment_row public.payment_sessions%rowtype;
    now_at timestamptz := clock_timestamp();
begin
    select * into payment_row from public.payment_sessions where id = p_session_id for update;
    if not found then return jsonb_build_object('status', 'not_found'); end if;
    if payment_row.patient_id <> p_patient_id then return jsonb_build_object('status', 'forbidden'); end if;
    if payment_row.status = 'Pending' and payment_row.expires_at <= now_at then
        update public.payment_sessions set status = 'Expired', updated_at = now_at where id = payment_row.id;
        update public.payment_intents set status = 'Expired', updated_at = now_at where id = payment_row.payment_intent_id;
        update public.appointments set payment_status = 'Expired', updated_at = now_at where unique_id = payment_row.appointment_id;
        return jsonb_build_object('status', 'Expired');
    end if;
    return jsonb_build_object('status', payment_row.status);
end;
$$;

create or replace function public.ensure_qr_demo_consultation(
    p_appointment_id text,
    p_consultation_id text,
    p_room_id text,
    p_meeting_url text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    appointment_row public.appointments%rowtype;
    consultation_row public.consultations%rowtype;
    inserted_count integer := 0;
    scheduled_start timestamptz;
begin
    select * into appointment_row from public.appointments where unique_id = p_appointment_id;
    if not found
       or appointment_row.status <> 'Confirmed'
       or appointment_row.payment_status <> 'Paid'
       or appointment_row.payment_mode <> 'Demo Wallet'
       or appointment_row.transaction_id is null
       or not exists (
           select 1 from public.payment_intents as intent
           where intent.appointment_id = appointment_row.unique_id
             and intent.status = 'Paid'
             and intent.provider_id = 'demo-wallet'
             and intent.transaction_id = appointment_row.transaction_id
       )
       or appointment_row.appointment_date is null
       or appointment_row.start_time is null then
        return jsonb_build_object('status', 'not_ready');
    end if;

    select * into consultation_row
    from public.consultations
    where appointment_id = p_appointment_id;
    if found then
        return to_jsonb(consultation_row) || jsonb_build_object('created', false);
    end if;

    scheduled_start := (appointment_row.appointment_date + appointment_row.start_time) at time zone 'Asia/Dhaka';
    insert into public.consultations (
        id, appointment_id, patient_id, doctor_id, meeting_provider,
        meeting_room_id, meeting_url, scheduled_at, scheduled_end_at, duration_minutes
    ) values (
        p_consultation_id, appointment_row.unique_id, appointment_row.patient_id, appointment_row.doctor_id,
        'jitsi', p_room_id, p_meeting_url, scheduled_start, scheduled_start + interval '30 minutes', 30
    )
    on conflict (appointment_id) do nothing;
    get diagnostics inserted_count = row_count;

    select * into consultation_row
    from public.consultations
    where appointment_id = p_appointment_id;
    if inserted_count = 1 then
        insert into public.consultation_events (
            id, consultation_id, appointment_id, event_type, scheduled_at
        ) values (
            'event:' || consultation_row.id || ':scheduled',
            consultation_row.id, appointment_row.unique_id, 'Scheduled', consultation_row.scheduled_at
        ) on conflict (id) do nothing;
        insert into public.notifications (id, recipient_id, message)
        values (
            'qr-consultation:' || consultation_row.id || ':patient',
            appointment_row.patient_id,
            'Telemedicine appointment confirmed. Your Medicare consultation room is ready.'
        ) on conflict (id) do nothing;
        insert into public.notifications (id, recipient_id, message)
        select
            'qr-consultation:' || consultation_row.id || ':doctor',
            doctors.user_id,
            'A Medicare telemedicine appointment is confirmed and its consultation room is ready.'
        from public.doctors as doctors
        where doctors.id = appointment_row.doctor_id
        on conflict (id) do nothing;
    end if;
    return to_jsonb(consultation_row) || jsonb_build_object('created', inserted_count = 1);
end;
$$;

create or replace function public.reset_demo_wallet(
    p_wallet_id text,
    p_user_id text,
    p_new_balance numeric,
    p_transaction_reference text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
    wallet_row public.demo_wallets%rowtype;
    old_balance numeric(12, 2);
begin
    if p_new_balance < 0 or p_new_balance > 1000000 then
        return jsonb_build_object('status', 'invalid_balance');
    end if;
    if not exists (select 1 from public.users where id = p_user_id and role = 'patient') then
        return jsonb_build_object('status', 'invalid_user');
    end if;
    insert into public.demo_wallets (id, user_id, virtual_balance, currency)
    values (p_wallet_id, p_user_id, 5000.00, 'BDT')
    on conflict (user_id) do nothing;
    select * into wallet_row from public.demo_wallets where user_id = p_user_id for update;
    old_balance := wallet_row.virtual_balance;
    update public.demo_wallets
    set virtual_balance = p_new_balance, updated_at = clock_timestamp()
    where id = wallet_row.id
    returning * into wallet_row;
    insert into public.demo_wallet_transactions (
        id, wallet_id, transaction_reference, transaction_type, amount,
        balance_before, balance_after, status
    ) values (
        p_transaction_reference, wallet_row.id, p_transaction_reference,
        'admin_reset', abs(p_new_balance - old_balance), old_balance, p_new_balance, 'Completed'
    );
    return to_jsonb(wallet_row);
end;
$$;

revoke all on function public.create_demo_qr_payment(text, text, text, text, text, date, time, timestamptz, text, text) from public, anon, authenticated;
revoke all on function public.ensure_demo_wallet(text, text) from public, anon, authenticated;
revoke all on function public.regenerate_demo_qr_payment(text, text, text, text, text, text, timestamptz) from public, anon, authenticated;
revoke all on function public.complete_demo_qr_payment(text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.cancel_demo_qr_payment(text, text) from public, anon, authenticated;
revoke all on function public.expire_demo_qr_payment(text, text) from public, anon, authenticated;
revoke all on function public.ensure_qr_demo_consultation(text, text, text, text) from public, anon, authenticated;
revoke all on function public.reset_demo_wallet(text, text, numeric, text) from public, anon, authenticated;
grant execute on function public.create_demo_qr_payment(text, text, text, text, text, date, time, timestamptz, text, text) to service_role;
grant execute on function public.ensure_demo_wallet(text, text) to service_role;
grant execute on function public.regenerate_demo_qr_payment(text, text, text, text, text, text, timestamptz) to service_role;
grant execute on function public.complete_demo_qr_payment(text, text, text, text, text) to service_role;
grant execute on function public.cancel_demo_qr_payment(text, text) to service_role;
grant execute on function public.expire_demo_qr_payment(text, text) to service_role;
grant execute on function public.ensure_qr_demo_consultation(text, text, text, text) to service_role;
grant execute on function public.reset_demo_wallet(text, text, numeric, text) to service_role;

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
    new.updated_at = now();
    return new;
end;
$$;

do $$
declare
    table_name text;
begin
    foreach table_name in array array[
        'departments', 'users', 'patients', 'doctors', 'receptionists', 'appointments',
        'prescriptions', 'prescription_items', 'prescription_tests', 'medicine_catalog',
        'investigation_catalog', 'health_records', 'health_record_shares',
        'daily_wellness_logs', 'symptom_logs', 'lab_reports', 'wellness_reminder_preferences',
        'medicine_reminders', 'medicine_logs', 'doctor_slots', 'payment_intents', 'payment_sessions',
        'demo_wallets', 'consultations',
        'consultation_reminder_preferences',
        'notifications', 'doctor_catalogs'
    ] loop
        execute format('drop trigger if exists set_updated_at on public.%I', table_name);
        execute format(
            'create trigger set_updated_at before update on public.%I for each row execute function public.set_updated_at()',
            table_name
        );
    end loop;
end;
$$;

grant usage on schema public to service_role;

do $$
declare
    table_name text;
begin
    foreach table_name in array array[
        'departments', 'users', 'patients', 'doctors', 'receptionists', 'sessions',
        'appointments', 'consultations', 'consultation_events', 'consultation_reminder_preferences',
        'prescriptions', 'prescription_items', 'prescription_tests',
        'medicine_catalog', 'investigation_catalog', 'health_records',
        'health_record_shares', 'daily_wellness_logs', 'symptom_logs', 'lab_reports',
        'wellness_reminder_preferences', 'medicine_reminders', 'medicine_reminder_times',
        'medicine_logs', 'doctor_slots', 'payment_intents', 'payment_sessions', 'demo_wallets',
        'demo_wallet_transactions', 'notifications',
        'doctor_catalogs', 'consultation_messages'
    ] loop
        execute format('alter table public.%I enable row level security', table_name);
        execute format('revoke all on table public.%I from anon, authenticated', table_name);
        execute format('grant all on table public.%I to service_role', table_name);
    end loop;
end;
$$;

notify pgrst, 'reload schema';
