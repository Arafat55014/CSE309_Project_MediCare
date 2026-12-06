do $$
begin
    if to_regclass('public.medicare_state') is not null then
        create table if not exists public.medicare_state_backup (
            id boolean primary key default true check (id),
            payload jsonb not null,
            updated_at timestamptz not null default now()
        );

        insert into public.medicare_state_backup (id, payload, updated_at)
        select id, payload, updated_at
        from public.medicare_state
        on conflict (id) do nothing;

        alter table public.medicare_state_backup enable row level security;
        revoke all on table public.medicare_state_backup from anon, authenticated;
        grant all on table public.medicare_state_backup to service_role;
    end if;
end;
$$;
