alter table public.health_records
    add column if not exists measurement_source text
        check (measurement_source in ('Home', 'Hospital', 'Diagnostic Center', 'Wearable Device', 'Not specified')),
    add column if not exists glucose_context text
        check (glucose_context in ('Fasting', 'Before meal', 'After meal', 'Random', 'Bedtime', 'Not specified')),
    add column if not exists heart_rate_context text
        check (heart_rate_context in ('Resting', 'After physical activity', 'Not specified')),
    add column if not exists temperature_site text
        check (temperature_site in ('Oral', 'Forehead', 'Underarm', 'Ear', 'Not specified'));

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
    foreach table_name in array array['daily_wellness_logs', 'lab_reports', 'wellness_reminder_preferences'] loop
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
        'daily_wellness_logs', 'symptom_logs', 'lab_reports', 'wellness_reminder_preferences'
    ] loop
        execute format('alter table public.%I enable row level security', table_name);
        execute format('revoke all on table public.%I from anon, authenticated', table_name);
        execute format('grant all on table public.%I to service_role', table_name);
    end loop;
end;
$$;

notify pgrst, 'reload schema';
