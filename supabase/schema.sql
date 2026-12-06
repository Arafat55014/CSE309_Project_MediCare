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
        'medicine_reminders', 'medicine_logs', 'doctor_slots', 'payment_intents', 'consultations',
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
        'medicine_logs', 'doctor_slots', 'payment_intents', 'notifications',
        'doctor_catalogs', 'consultation_messages'
    ] loop
        execute format('alter table public.%I enable row level security', table_name);
        execute format('revoke all on table public.%I from anon, authenticated', table_name);
        execute format('grant all on table public.%I to service_role', table_name);
    end loop;
end;
$$;

notify pgrst, 'reload schema';
