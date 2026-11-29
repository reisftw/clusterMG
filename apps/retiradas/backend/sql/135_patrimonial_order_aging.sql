alter table patrimonial_assets
  add column if not exists order_opened_at timestamptz;

update patrimonial_assets asset
set order_opened_at = service_order.data_abertura
from ordens_servico service_order
where asset.order_opened_at is null
  and asset.service_order_id <> ''
  and service_order.id = asset.service_order_id
  and service_order.data_abertura is not null;

create index if not exists patrimonial_assets_order_opened_idx
  on patrimonial_assets(order_opened_at)
  where eligible = true and status <> 'STALE';

