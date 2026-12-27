import { mkdirSync } from 'node:fs';
import { config } from './config.ts';

export interface Db {
  q<T = any>(sql: string, params?: unknown[]): Promise<T[]>;
  close(): Promise<void>;
}

// Append-only events are the per-shipment timeline. Everything else is current state.
const SCHEMA = `
create table if not exists tenants (
  id text primary key, key_cipher text not null, created_at timestamptz not null default now());
create table if not exists cases (
  id text primary key, tenant_id text not null references tenants(id), channel text not null default 'live',
  ndr_id text not null, awb text not null, brand text not null, reason_code text not null, courier_remark text,
  attempt_no int, attempted_at timestamptz, payment_mode text, cod_amount numeric, item text,
  customer_name text, phone text, phone_hash text, preferred_language text, address jsonb not null,
  status text not null default 'new', needs_ops boolean not null default false, ops_reason text, taken_by text,
  language text, state jsonb not null default '{}', outcome text, write_seq int not null default 0,
  contacted_at timestamptz, last_customer_at timestamptz, reminded_at timestamptz, resolved_at timestamptz,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (tenant_id, channel, ndr_id));
alter table cases add column if not exists story text;
alter table cases add column if not exists claims jsonb not null default '[]';
alter table cases add column if not exists story_text text;
alter table cases add column if not exists story_at timestamptz;
create table if not exists settings (name text primary key, value text not null);
create index if not exists cases_list on cases (tenant_id, channel, status, attempted_at desc);
create table if not exists messages (
  id bigserial primary key, case_id text not null references cases(id), sender text not null,
  text text not null, created_at timestamptz not null default now());
create index if not exists messages_case on messages (case_id, id);
create table if not exists events (
  id bigserial primary key, case_id text not null references cases(id), awb text not null,
  type text not null, actor text not null, detail jsonb not null default '{}', at timestamptz not null default now());
create index if not exists events_case on events (case_id, id);
create table if not exists outbox (
  id bigserial primary key, case_id text not null references cases(id), tenant_id text not null, awb text not null,
  action text not null, payload jsonb not null, idem_key text not null unique, status text not null default 'pending',
  attempts int not null default 0, last_error text, result jsonb, next_try_at timestamptz not null default now(),
  created_at timestamptz not null default now(), done_at timestamptz);
create index if not exists outbox_due on outbox (status, next_try_at);
create table if not exists opt_outs (
  scope text not null, subject text not null, at timestamptz not null default now(), primary key (scope, subject));
create table if not exists llm_calls (
  id bigserial primary key, case_id text, model text not null, input_tokens int not null, output_tokens int not null,
  cost_usd numeric not null, ms int not null, ok boolean not null, at timestamptz not null default now());
`;

export async function openDb(url = config.databaseUrl, dir = '.data/pg'): Promise<Db> {
  if (url) {
    const { default: pg } = await import('pg');
    const pool = new pg.Pool({ connectionString: url, max: 10 });
    await pool.query(SCHEMA);
    return { q: async (sql, params) => (await pool.query(sql, params as any[])).rows as any, close: () => pool.end() };
  }
  const { PGlite } = await import('@electric-sql/pglite');
  if (dir !== 'memory') mkdirSync(dir, { recursive: true });
  const lite = dir === 'memory' ? new PGlite() : new PGlite(dir);
  await lite.exec(SCHEMA);
  return { q: async (sql, params) => (await lite.query(sql, params as any[])).rows as any, close: () => lite.close() };
}
