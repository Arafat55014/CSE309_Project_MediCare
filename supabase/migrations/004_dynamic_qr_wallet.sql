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
create index if not exists payment_sessions_patient_created_idx on public.payment_sessions (patient_id, created_at desc);
create index if not exists payment_sessions_expiry_idx on public.payment_sessions (status, expires_at);
create unique index if not exists payment_sessions_pending_appointment_uq
    on public.payment_sessions (appointment_id) where status = 'Pending';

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

create or replace function public.create_demo_qr_payment(
    p_appointment_id text, p_payment_intent_id text, p_session_id text,
    p_patient_id text, p_doctor_id text, p_appointment_date date, p_start_time time,
    p_expires_at timestamptz, p_token_hash text, p_payment_reference text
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
        p_appointment_id, patient_row.id, patient_row.username, patient_row.full_name,
        doctor_row.id, doctor_row.full_name, doctor_row.specialty, p_appointment_date,
        p_start_time, 'Waiting', 'telemedicine', null, fee, 'Pending',
        'Demo Wallet', 'Medicare QR Demo Wallet'
    );
    insert into public.payment_intents (
        id, patient_id, doctor_id, appointment_id, appointment_date, start_time,
        method, provider_id, mode, amount, status, created_at, expires_at
    ) values (
        p_payment_intent_id, patient_row.id, doctor_row.id, p_appointment_id,
        p_appointment_date, p_start_time, 'Demo bKash', 'demo-wallet', 'demo',
        fee, 'Pending', now(), p_expires_at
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
        'status', 'created', 'amount', fee, 'doctor_name', doctor_row.full_name,
        'appointment_id', p_appointment_id, 'payment_intent_id', p_payment_intent_id,
        'session_id', p_session_id, 'expires_at', p_expires_at
    );
end;
$$;

create or replace function public.ensure_demo_wallet(p_wallet_id text, p_user_id text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare wallet_row public.demo_wallets%rowtype;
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
    p_old_session_id text, p_patient_id text, p_payment_intent_id text,
    p_session_id text, p_token_hash text, p_payment_reference text,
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
    select * into old_session from public.payment_sessions where id = p_old_session_id for update;
    if not found or old_session.patient_id <> p_patient_id then
        return jsonb_build_object('status', 'not_found');
    end if;
    if old_session.status not in ('Expired', 'Failed') then
        return jsonb_build_object('status', 'not_regenerable');
    end if;
    select * into appointment_row from public.appointments
    where unique_id = old_session.appointment_id for update;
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
        'status', 'created', 'amount', old_session.amount,
        'appointment_id', appointment_row.unique_id,
        'payment_intent_id', p_payment_intent_id, 'session_id', p_session_id,
        'expires_at', p_expires_at
    );
end;
$$;

create or replace function public.complete_demo_qr_payment(
    p_session_id text, p_token_hash text, p_patient_id text,
    p_transaction_id text, p_failure_reference text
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
    select * into payment_row from public.payment_sessions
    where id = p_session_id and token_hash = p_token_hash for update;
    if not found then return jsonb_build_object('status', 'not_found'); end if;
    if payment_row.patient_id <> p_patient_id then return jsonb_build_object('status', 'forbidden'); end if;
    if payment_row.status = 'Completed' then
        select * into wallet_row from public.demo_wallets where user_id = p_patient_id;
        return jsonb_build_object('status', 'Completed', 'transaction_id', payment_row.transaction_id, 'balance', wallet_row.virtual_balance);
    end if;
    if payment_row.status <> 'Pending' then return jsonb_build_object('status', payment_row.status); end if;
    if payment_row.expires_at <= now_at then
        update public.payment_sessions set status = 'Expired', updated_at = now_at where id = payment_row.id;
        update public.payment_intents set status = 'Expired', updated_at = now_at where id = payment_row.payment_intent_id;
        update public.appointments set payment_status = 'Expired', updated_at = now_at where unique_id = payment_row.appointment_id;
        return jsonb_build_object('status', 'Expired');
    end if;
    select * into appointment_row from public.appointments
    where unique_id = payment_row.appointment_id for update;
    select * into intent_row from public.payment_intents
    where id = payment_row.payment_intent_id for update;
    if not found or appointment_row.patient_id <> p_patient_id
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
    select * into wallet_row from public.demo_wallets
    where user_id = p_patient_id for update;
    if not found then return jsonb_build_object('status', 'wallet_missing'); end if;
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
        return jsonb_build_object('status', 'insufficient_balance', 'balance', wallet_row.virtual_balance, 'amount', payment_row.amount);
    end if;
    update public.demo_wallets
    set virtual_balance = virtual_balance - payment_row.amount, updated_at = now_at
    where id = wallet_row.id returning * into wallet_row;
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
    set status = 'Confirmed', payment_status = 'Paid', payment_mode = 'Demo Wallet',
        payment_method = 'Medicare QR Demo Wallet', transaction_id = p_transaction_id,
        paid_at = now_at, updated_at = now_at
    where unique_id = payment_row.appointment_id;
    return jsonb_build_object('status', 'Completed', 'transaction_id', p_transaction_id, 'balance', wallet_row.virtual_balance);
end;
$$;

create or replace function public.cancel_demo_qr_payment(p_session_id text, p_patient_id text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare payment_row public.payment_sessions%rowtype; now_at timestamptz := clock_timestamp();
begin
    select * into payment_row from public.payment_sessions where id = p_session_id for update;
    if not found then return jsonb_build_object('status', 'not_found'); end if;
    if payment_row.patient_id <> p_patient_id then return jsonb_build_object('status', 'forbidden'); end if;
    if payment_row.status <> 'Pending' then return jsonb_build_object('status', payment_row.status); end if;
    update public.payment_sessions set status = 'Cancelled', updated_at = now_at where id = payment_row.id;
    update public.payment_intents set status = 'Cancelled', updated_at = now_at where id = payment_row.payment_intent_id;
    update public.appointments set status = 'Cancelled', payment_status = 'Cancelled', updated_at = now_at
    where unique_id = payment_row.appointment_id and status = 'Waiting';
    return jsonb_build_object('status', 'Cancelled');
end;
$$;

create or replace function public.expire_demo_qr_payment(p_session_id text, p_patient_id text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare payment_row public.payment_sessions%rowtype; now_at timestamptz := clock_timestamp();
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
    p_appointment_id text, p_consultation_id text, p_room_id text, p_meeting_url text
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
    if not found or appointment_row.status <> 'Confirmed'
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
       or appointment_row.appointment_date is null or appointment_row.start_time is null then
        return jsonb_build_object('status', 'not_ready');
    end if;
    select * into consultation_row from public.consultations where appointment_id = p_appointment_id;
    if found then return to_jsonb(consultation_row) || jsonb_build_object('created', false); end if;
    scheduled_start := (appointment_row.appointment_date + appointment_row.start_time) at time zone 'Asia/Dhaka';
    insert into public.consultations (
        id, appointment_id, patient_id, doctor_id, meeting_provider,
        meeting_room_id, meeting_url, scheduled_at, scheduled_end_at, duration_minutes
    ) values (
        p_consultation_id, appointment_row.unique_id, appointment_row.patient_id, appointment_row.doctor_id,
        'jitsi', p_room_id, p_meeting_url, scheduled_start, scheduled_start + interval '30 minutes', 30
    ) on conflict (appointment_id) do nothing;
    get diagnostics inserted_count = row_count;
    select * into consultation_row from public.consultations where appointment_id = p_appointment_id;
    if inserted_count = 1 then
        insert into public.consultation_events (id, consultation_id, appointment_id, event_type, scheduled_at)
        values ('event:' || consultation_row.id || ':scheduled', consultation_row.id,
            appointment_row.unique_id, 'Scheduled', consultation_row.scheduled_at)
        on conflict (id) do nothing;
        insert into public.notifications (id, recipient_id, message)
        values ('qr-consultation:' || consultation_row.id || ':patient', appointment_row.patient_id,
            'Telemedicine appointment confirmed. Your Medicare consultation room is ready.')
        on conflict (id) do nothing;
        insert into public.notifications (id, recipient_id, message)
        select 'qr-consultation:' || consultation_row.id || ':doctor', doctors.user_id,
            'A Medicare telemedicine appointment is confirmed and its consultation room is ready.'
        from public.doctors as doctors where doctors.id = appointment_row.doctor_id
        on conflict (id) do nothing;
    end if;
    return to_jsonb(consultation_row) || jsonb_build_object('created', inserted_count = 1);
end;
$$;

create or replace function public.reset_demo_wallet(
    p_wallet_id text, p_user_id text, p_new_balance numeric, p_transaction_reference text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare wallet_row public.demo_wallets%rowtype; old_balance numeric(12, 2);
begin
    if p_new_balance < 0 or p_new_balance > 1000000 then return jsonb_build_object('status', 'invalid_balance'); end if;
    if not exists (select 1 from public.users where id = p_user_id and role = 'patient') then
        return jsonb_build_object('status', 'invalid_user');
    end if;
    insert into public.demo_wallets (id, user_id, virtual_balance, currency)
    values (p_wallet_id, p_user_id, 5000.00, 'BDT') on conflict (user_id) do nothing;
    select * into wallet_row from public.demo_wallets where user_id = p_user_id for update;
    old_balance := wallet_row.virtual_balance;
    update public.demo_wallets set virtual_balance = p_new_balance, updated_at = clock_timestamp()
    where id = wallet_row.id returning * into wallet_row;
    insert into public.demo_wallet_transactions (
        id, wallet_id, transaction_reference, transaction_type, amount,
        balance_before, balance_after, status
    ) values (
        p_transaction_reference, wallet_row.id, p_transaction_reference, 'admin_reset',
        abs(p_new_balance - old_balance), old_balance, p_new_balance, 'Completed'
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
returns trigger language plpgsql as $$
begin
    new.updated_at = now();
    return new;
end;
$$;
drop trigger if exists set_updated_at on public.payment_sessions;
create trigger set_updated_at before update on public.payment_sessions
for each row execute function public.set_updated_at();
drop trigger if exists set_updated_at on public.demo_wallets;
create trigger set_updated_at before update on public.demo_wallets
for each row execute function public.set_updated_at();

alter table public.payment_sessions enable row level security;
alter table public.demo_wallets enable row level security;
alter table public.demo_wallet_transactions enable row level security;
revoke all on table public.payment_sessions, public.demo_wallets, public.demo_wallet_transactions from anon, authenticated;
grant all on table public.payment_sessions, public.demo_wallets, public.demo_wallet_transactions to service_role;
grant usage on schema public to service_role;

notify pgrst, 'reload schema';
