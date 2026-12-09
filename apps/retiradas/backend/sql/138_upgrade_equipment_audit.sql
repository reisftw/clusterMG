-- Auditoria de equipamentos que permaneceram vinculados apos upgrade.
-- Rollback: drop table upgrade_equipment_findings; drop table upgrade_equipment_runs;

create table if not exists upgrade_equipment_runs (
  id bigserial primary key,
  status text not null check (status in ('RUNNING','COMPLETE','FAILED')),
  range_start date not null,
  range_end date not null,
  orders_scanned int not null default 0,
  candidates int not null default 0,
  findings int not null default 0,
  error_message text,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);

create table if not exists upgrade_equipment_findings (
  upgrade_order_id bigint primary key,
  upgrade_order_number text not null,
  upgrade_finished_at timestamptz,
  client_id bigint,
  client_code text,
  client_name text not null,
  service_id bigint,
  city text,
  old_plan text,
  new_plan text,
  reason text not null,
  equipment jsonb not null default '[]'::jsonb,
  withdrawal_order_number text,
  status text not null default 'PENDING' check (status in ('PENDING','WITHDRAWAL_FOUND','RESOLVED')),
  evidence jsonb not null default '{}'::jsonb,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  resolved_at timestamptz
);

create index if not exists upgrade_equipment_findings_status_idx
  on upgrade_equipment_findings (status, upgrade_finished_at desc);
create index if not exists upgrade_equipment_findings_client_idx
  on upgrade_equipment_findings (client_code, client_id);
create index if not exists upgrade_equipment_runs_started_idx
  on upgrade_equipment_runs (started_at desc);
