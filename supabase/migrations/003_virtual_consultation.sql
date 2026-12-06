alter table public.payment_intents
    add column if not exists presentation_demo boolean not null default false;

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

drop trigger if exists set_updated_at on public.consultations;
create trigger set_updated_at
    before update on public.consultations
    for each row execute function public.set_updated_at();
drop trigger if exists set_updated_at on public.consultation_reminder_preferences;
create trigger set_updated_at
    before update on public.consultation_reminder_preferences
    for each row execute function public.set_updated_at();

alter table public.consultations enable row level security;
alter table public.consultation_events enable row level security;
alter table public.consultation_reminder_preferences enable row level security;
revoke all on table public.consultations, public.consultation_events, public.consultation_reminder_preferences from anon, authenticated;
grant all on table public.consultations, public.consultation_events, public.consultation_reminder_preferences to service_role;

notify pgrst, 'reload schema';
