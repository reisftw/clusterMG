create table if not exists patrimonial_model_values (
  source_key text primary key,
  unit_value numeric(14,2) not null default 0 check (unit_value >= 0),
  annual_depreciation_percent numeric(6,3) not null default 0 check (annual_depreciation_percent between 0 and 100),
  residual_percent numeric(6,3) not null default 0 check (residual_percent between 0 and 100),
  market_value numeric(14,2) not null default 0 check (market_value >= 0),
  market_source_url text not null default '',
  market_label text not null default '',
  effective_from timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by text not null default 'sistema' -- NOSONAR: valor padrao de auditoria repetido intencionalmente entre tabelas.
);

create table if not exists patrimonial_value_history (
  id bigserial primary key,
  source_key text not null,
  previous_value jsonb not null default '{}'::jsonb,
  current_value jsonb not null,
  effective_from timestamptz not null default now(),
  changed_at timestamptz not null default now(),
  changed_by text not null,
  reason text not null default ''
);

create index if not exists patrimonial_value_history_source_idx
  on patrimonial_value_history (source_key, changed_at desc);

create table if not exists patrimonial_policies (
  policy_key text primary key,
  scope_type text not null check (scope_type in ('TECHNOLOGY','CATEGORY','MODEL')), -- NOSONAR: valores do dominio tambem compoem as sementes abaixo.
  scope_value text not null,
  unit_value numeric(14,2) not null default 0 check (unit_value >= 0),
  annual_depreciation_percent numeric(6,3) not null check (annual_depreciation_percent between 0 and 100),
  residual_percent numeric(6,3) not null check (residual_percent between 0 and 100),
  active boolean not null default true,
  effective_from timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by text not null default 'sistema' -- NOSONAR: valor padrao de auditoria repetido intencionalmente entre tabelas.
);

insert into patrimonial_policies
  (policy_key, scope_type, scope_value, unit_value, annual_depreciation_percent, residual_percent)
values
  ('technology:AX', 'TECHNOLOGY', 'AX', 210, 15, 20), -- NOSONAR: matriz de sementes explicita.
  ('technology:AC', 'TECHNOLOGY', 'AC', 150, 20, 20), -- NOSONAR
  ('technology:FAST', 'TECHNOLOGY', 'FAST', 105, 25, 10), -- NOSONAR
  ('technology:BRIDGE', 'TECHNOLOGY', 'BRIDGE', 0, 20, 20), -- NOSONAR
  ('category:UNIFI', 'CATEGORY', 'UNIFI', 0, 15, 20), -- NOSONAR
  ('category:FONTE', 'CATEGORY', 'FONTE', 0, 25, 10) -- NOSONAR
on conflict (policy_key) do nothing;

create table if not exists patrimonial_asset_events (
  id bigserial primary key,
  event_key text not null unique,
  asset_identity text not null,
  event_type text not null,
  source_type text not null,
  source_id text not null default '',
  occurred_at timestamptz not null,
  reference_value numeric(14,2),
  depreciated_value numeric(14,2),
  valuation_snapshot jsonb not null default '{}'::jsonb,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  created_by text not null default 'sistema' -- NOSONAR: valor padrao de auditoria repetido intencionalmente entre tabelas.
);

create index if not exists patrimonial_asset_events_asset_idx
  on patrimonial_asset_events (asset_identity, occurred_at desc);
create index if not exists patrimonial_asset_events_type_idx
  on patrimonial_asset_events (event_type, occurred_at desc);

create table if not exists patrimonial_daily_snapshots (
  snapshot_date date primary key,
  payload jsonb not null,
  created_at timestamptz not null default now()
);
