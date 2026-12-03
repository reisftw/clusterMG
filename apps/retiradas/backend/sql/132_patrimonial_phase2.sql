alter table patrimonial_model_values
  add column if not exists manual_category text,
  add column if not exists manual_technology text,
  add column if not exists manufacturer text,
  add column if not exists normalized_model text,
  add column if not exists wifi_standard text,
  add column if not exists ethernet_capacity text,
  add column if not exists optical_technology text,
  add column if not exists classification_confidence text,
  add column if not exists classification_evidence text,
  add column if not exists eligibility boolean,
  add column if not exists status text not null default 'ACTIVE';

create table if not exists patrimonial_catalog_options (
  option_type text not null check (option_type in ('CATEGORY','TECHNOLOGY')), -- NOSONAR: valores do dominio tambem compoem as sementes abaixo.
  code text not null,
  label text not null,
  eligible boolean not null default false,
  unit_value numeric(14,2) not null default 0 check (unit_value >= 0),
  annual_depreciation_percent numeric(6,3) not null default 0 check (annual_depreciation_percent between 0 and 100),
  residual_percent numeric(6,3) not null default 0 check (residual_percent between 0 and 100),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by text not null default 'sistema', -- NOSONAR: valor padrao de auditoria repetido intencionalmente entre tabelas.
  primary key (option_type, code)
);

insert into patrimonial_catalog_options
  (option_type, code, label, eligible, unit_value, annual_depreciation_percent, residual_percent)
values
  ('CATEGORY','ONT','ONT',true,0,0,0), ('CATEGORY','ONU','ONU',true,0,0,0), -- NOSONAR: matriz de sementes explicita.
  ('CATEGORY','ROTEADOR','Roteador',true,0,0,0), ('CATEGORY','UNIFI','UniFi',false,0,15,20), -- NOSONAR
  ('CATEGORY','ACCESS_POINT','Access point',false,0,15,20), ('CATEGORY','RADIO_CPE','Radio/CPE',false,0,20,20), -- NOSONAR
  ('CATEGORY','SWITCH','Switch',false,0,20,20), ('CATEGORY','ROUTERBOARD','Routerboard',false,0,20,20), -- NOSONAR
  ('CATEGORY','CONVERSOR_MIDIA','Conversor de midia',false,0,20,20), ('CATEGORY','FONTE','Fonte',false,0,25,10), -- NOSONAR
  ('CATEGORY','INSUMO','Insumo',false,0,0,0), ('CATEGORY','NAO_IDENTIFICADO','Nao identificado',false,0,0,0), -- NOSONAR
  ('TECHNOLOGY','AX','Wi-Fi 6 / AX',false,210,15,20), ('TECHNOLOGY','AC','Wi-Fi 5 / AC',false,150,20,20), -- NOSONAR
  ('TECHNOLOGY','FAST','Fast / Wi-Fi 4',false,105,25,10), ('TECHNOLOGY','BRIDGE','Bridge',false,0,20,20), -- NOSONAR
  ('TECHNOLOGY','NAO_IDENTIFICADO','Nao identificado',false,0,0,0) -- NOSONAR
on conflict (option_type, code) do nothing;

create table if not exists patrimonial_model_aliases (
  id bigserial primary key,
  alias_normalized text not null unique,
  alias_display text not null,
  model_key text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by text not null default 'sistema' -- NOSONAR: valor padrao de auditoria repetido intencionalmente entre tabelas.
);
create index if not exists patrimonial_model_aliases_model_idx on patrimonial_model_aliases(model_key);

create table if not exists patrimonial_sync_queue (
  id bigserial primary key,
  queue_key text not null unique,
  client_id text not null,
  service_id text not null default '',
  priority integer not null default 100,
  status text not null default 'PENDING' check (status in ('PENDING','RUNNING','COMPLETE','EMPTY','FAILED','BLOCKED')), -- NOSONAR: estados do dominio sao deliberadamente explicitos.
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  checkpoint jsonb not null default '{}'::jsonb,
  last_error text not null default '',
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  updated_at timestamptz not null default now()
);
create index if not exists patrimonial_sync_queue_pending_idx on patrimonial_sync_queue(status, next_attempt_at, priority, id);

create table if not exists patrimonial_assets (
  asset_identity text primary key,
  source_item_id text not null default '',
  client_id text not null default '',
  client_code text not null default '',
  client_name text not null default '',
  contract_id text not null default '',
  service_id text not null default '',
  service_order_id text not null default '',
  model_key text not null,
  model_name text not null,
  manufacturer text not null default '',
  category text not null,
  technology text not null,
  mac_masked text not null default '',
  serial_masked text not null default '',
  regional text not null default '',
  city text not null default '',
  neighborhood text not null default '',
  latitude numeric(10,7),
  longitude numeric(10,7),
  entry_date timestamptz,
  entry_date_source text not null default 'UNKNOWN',
  status text not null default 'PENDING',
  physical_status text not null default 'UNKNOWN',
  reference_value numeric(14,2) not null default 0,
  current_value numeric(14,2),
  valuation_snapshot jsonb not null default '{}'::jsonb,
  source_payload jsonb not null default '{}'::jsonb,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  recovered_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table patrimonial_assets add column if not exists eligible boolean not null default false;
create index if not exists patrimonial_assets_client_idx on patrimonial_assets(client_id, client_code);
create index if not exists patrimonial_assets_location_idx on patrimonial_assets(regional, city, neighborhood);
create index if not exists patrimonial_assets_status_idx on patrimonial_assets(status, technology, category);

create table if not exists patrimonial_admin_audit (
  id bigserial primary key,
  action text not null,
  entity_type text not null,
  entity_id text not null,
  previous_value jsonb not null default '{}'::jsonb,
  current_value jsonb not null default '{}'::jsonb,
  reason text not null default '',
  correlation_id text not null default '',
  created_at timestamptz not null default now(),
  created_by text not null
);
create index if not exists patrimonial_admin_audit_entity_idx on patrimonial_admin_audit(entity_type, entity_id, created_at desc);

create table if not exists patrimonial_goals (
  id bigserial primary key,
  scope_type text not null,
  scope_value text not null default '',
  metric text not null,
  period_start date not null,
  period_end date not null,
  target_value numeric(16,2) not null check (target_value >= 0),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by text not null,
  unique(scope_type, scope_value, metric, period_start, period_end)
);

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'retorninho') then
    grant select, insert, update, delete on
      patrimonial_catalog_options,
      patrimonial_model_aliases,
      patrimonial_sync_queue,
      patrimonial_assets,
      patrimonial_admin_audit,
      patrimonial_goals
    to retorninho;

    grant usage, select on all sequences in schema public to retorninho;
  end if;
end
$$;
