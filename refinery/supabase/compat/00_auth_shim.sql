-- Plain-Postgres stand-in for the parts of Supabase that the schema relies on.
-- Use it for local tests, and for the Google Cloud profile (Cloud SQL).
-- NEVER run it against a Supabase project: Supabase already owns these objects.

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin noinherit; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin noinherit; end if;
end $$;

create schema if not exists auth;
grant usage on schema auth to anon, authenticated;

create table if not exists auth.users (
  id uuid primary key,
  email text unique,
  email_confirmed_at timestamptz
);

-- Same contract as Supabase: the caller's verified JWT claims live in a
-- transaction-local setting, and `sub` is the user id.
create or replace function auth.uid() returns uuid
language sql stable
as $$
  select nullif(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub', '')::uuid
$$;
grant execute on function auth.uid() to anon, authenticated;
