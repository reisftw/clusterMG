create table if not exists patrimonial_hubsoft_movements (
  movement_id bigint primary key,
  movement_code text not null default '',
  client_id text not null,
  client_code text not null default '',
  client_name text not null default '',
  service_id text not null default '',
  service_order_id text not null default '',
  movement_type text not null,
  movement_prefix text not null default '',
  source_type text not null default '',
  source_label text not null default '',
  destination_type text not null default '',
  destination_label text not null default '',
  technician_name text not null default '',
  occurred_at timestamptz not null,
  platform text not null default '',
  reconciliation_status text not null default 'PENDING',
  raw_payload jsonb not null default '{}'::jsonb,
  fetched_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists patrimonial_hubsoft_movements_client_idx
  on patrimonial_hubsoft_movements (client_id, occurred_at desc);
create index if not exists patrimonial_hubsoft_movements_order_idx
  on patrimonial_hubsoft_movements (service_order_id, occurred_at desc);

create table if not exists patrimonial_hubsoft_movement_products (
  movement_id bigint not null references patrimonial_hubsoft_movements(movement_id) on delete cascade,
  movement_product_id bigint not null,
  product_id text not null default '',
  product_name text not null,
  quantity numeric(12,3) not null default 1,
  asset_identity text references patrimonial_assets(asset_identity) on delete set null,
  network_asset boolean not null default false,
  reconciliation_status text not null default 'UNRESOLVED',
  raw_payload jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (movement_id, movement_product_id)
);

create index if not exists patrimonial_hubsoft_movement_products_asset_idx
  on patrimonial_hubsoft_movement_products (asset_identity, movement_id);
create index if not exists patrimonial_hubsoft_movement_products_pending_idx
  on patrimonial_hubsoft_movement_products (reconciliation_status, network_asset)
  where network_asset = true and reconciliation_status <> 'MATCHED';

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'retorninho') then
    grant select, insert, update, delete on
      patrimonial_hubsoft_movements,
      patrimonial_hubsoft_movement_products
    to retorninho;
  end if;
end
$$;
