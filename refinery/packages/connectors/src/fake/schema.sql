-- A stand-in CRM for local use. It is a separate system that happens to share the
-- database server: Refinery only ever reaches it through the connector.
create schema if not exists fake_crm;
create table if not exists fake_crm.records (
  account text not null, object_type text not null, external_id text not null,
  props jsonb not null default '{}', updated_at timestamptz not null default clock_timestamp(),
  updated_by text not null default 'import', deleted boolean not null default false,
  primary key (account, object_type, external_id)
);
create index if not exists records_changed on fake_crm.records (account, object_type, updated_at, external_id);
create table if not exists fake_crm.links (
  account text not null, from_type text not null, from_id text not null, to_type text not null, to_id text not null,
  primary key (account, from_type, from_id, to_type, to_id)
);
create table if not exists fake_crm.writes (account text not null, idempotency_key text not null, response jsonb not null, at timestamptz not null default now(), primary key (account, idempotency_key));
grant usage on schema fake_crm to refinery_worker;
grant select, insert, update, delete on all tables in schema fake_crm to refinery_worker;
