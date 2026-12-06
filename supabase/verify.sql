select table_name
from information_schema.tables
where table_schema = 'public'
  and table_name in (
      'consultations', 'consultation_events', 'consultation_reminder_preferences',
      'payment_sessions', 'demo_wallets', 'demo_wallet_transactions'
  )
order by table_name;

select table_name, column_name, data_type, is_nullable
from information_schema.columns
where table_schema = 'public'
  and table_name in (
      'consultations', 'consultation_events', 'consultation_reminder_preferences',
      'payment_sessions', 'demo_wallets', 'demo_wallet_transactions'
  )
order by table_name, ordinal_position;

select c.relname as table_name, c.relrowsecurity as rls_enabled
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname in (
      'consultations', 'consultation_events', 'consultation_reminder_preferences',
      'payment_sessions', 'demo_wallets', 'demo_wallet_transactions'
  )
order by c.relname;

select indexname, tablename
from pg_indexes
where schemaname = 'public'
  and tablename in (
      'consultations', 'consultation_events', 'consultation_reminder_preferences',
      'payment_sessions', 'demo_wallets', 'demo_wallet_transactions'
  )
order by tablename, indexname;

select column_name, data_type, is_nullable
from information_schema.columns
where table_schema = 'public'
  and table_name = 'payment_intents'
  and column_name = 'presentation_demo';
