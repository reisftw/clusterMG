alter table patrimonial_assets
  add column if not exists order_opened_at timestamptz;

update patrimonial_assets asset
set order_opened_at = service_order.data_abertura
from ordens_servico service_order
where asset.order_opened_at is null
  and asset.service_order_id <> ''
  and service_order.id = asset.service_order_id
  and service_order.data_abertura is not null;

with latest_open_order as (
  select distinct on (client_key)
    client_key,
    data_abertura
  from (
    select
      coalesce(source_payload->>'id_cliente', source_payload#>>'{cliente,id_cliente}', codigo_cliente) client_key,
      data_abertura
    from ordens_servico
    where source_collection = 'ordens_abertas'
      and data_abertura is not null
  ) orders
  where client_key is not null and client_key <> ''
  order by client_key, data_abertura desc
)
update patrimonial_assets asset
set order_opened_at = latest.data_abertura
from latest_open_order latest
where asset.order_opened_at is null
  and latest.client_key = coalesce(nullif(asset.client_id, ''), asset.client_code);

create index if not exists patrimonial_assets_order_opened_idx
  on patrimonial_assets(order_opened_at)
  where eligible = true and status <> 'STALE';

