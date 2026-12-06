create table if not exists public.medicare_state (
    id boolean primary key default true check (id),
    payload jsonb not null,
    updated_at timestamptz not null default now()
);

alter table public.medicare_state enable row level security;
revoke all on table public.medicare_state from anon, authenticated;
grant select, insert, update on table public.medicare_state to service_role;
