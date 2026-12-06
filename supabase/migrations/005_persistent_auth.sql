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

notify pgrst, 'reload schema';
