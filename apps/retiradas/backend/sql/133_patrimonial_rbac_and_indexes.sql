-- Retiradas: RBAC granular e indices da Central Patrimonial.
-- Migracao aditiva; rollback de aplicacao permanece compativel.

create index if not exists patrimonial_assets_client_value_idx
  on patrimonial_assets(client_id, client_code, current_value desc)
  where eligible = true and status <> 'STALE';
create index if not exists patrimonial_assets_service_order_idx
  on patrimonial_assets(service_order_id)
  where service_order_id <> '';
create index if not exists patrimonial_assets_contract_idx
  on patrimonial_assets(contract_id)
  where contract_id <> '';
create index if not exists patrimonial_asset_events_asset_date_idx
  on patrimonial_asset_events(asset_identity, occurred_at desc);
create index if not exists patrimonial_daily_snapshots_date_idx
  on patrimonial_daily_snapshots(snapshot_date desc);

with catalog as (
  select 'logistica'::text section_id, 'Logistica'::text section_label,
    'patrimonio'::text feature_id, 'Gestao patrimonial'::text feature_label
), permissions(id, action, sort_order, description) as (
  values
    ('patrimonio.view', 'view', 780, 'Consultar inventario e dados operacionais patrimoniais.'), -- NOSONAR: matriz RBAC explicita.
    ('patrimonio.finance.view', 'view', 781, 'Consultar valores e indicadores financeiros patrimoniais.'), -- NOSONAR
    ('patrimonio.export', 'view', 782, 'Exportar relatorios patrimoniais.'), -- NOSONAR
    ('patrimonio.values.manage', 'manage', 783, 'Gerenciar valores e depreciacao patrimonial.'), -- NOSONAR
    ('patrimonio.catalog.manage', 'manage', 784, 'Gerenciar catalogo e aliases patrimoniais.'), -- NOSONAR
    ('patrimonio.goals.manage', 'manage', 785, 'Gerenciar metas patrimoniais.'), -- NOSONAR
    ('patrimonio.audit.view', 'view', 786, 'Consultar auditoria e sincronizacao patrimonial.'), -- NOSONAR
    ('patrimonio.manage', 'manage', 787, 'Administrar integralmente a Central Patrimonial.') -- NOSONAR
)
insert into app_permissions(id,section_id,section_label,feature_id,feature_label,action,sort_order,legacy_permission,description)
select p.id,c.section_id,c.section_label,c.feature_id,c.feature_label,p.action,p.sort_order,null,p.description
from permissions p cross join catalog c
on conflict(id) do update set section_id=excluded.section_id,section_label=excluded.section_label,
  feature_id=excluded.feature_id,feature_label=excluded.feature_label,action=excluded.action,
  sort_order=excluded.sort_order,description=excluded.description,active=true,deprecated=false;

insert into app_role_permissions(role_id,permission)
select role_id,permission from (values
  ('admin','patrimonio.view'),('admin','patrimonio.finance.view'),('admin','patrimonio.export'), -- NOSONAR: matriz RBAC explicita.
  ('admin','patrimonio.values.manage'),('admin','patrimonio.catalog.manage'),('admin','patrimonio.goals.manage'), -- NOSONAR
  ('admin','patrimonio.audit.view'),('admin','patrimonio.manage'), -- NOSONAR
  ('backoffice_retirada','patrimonio.view'),('backoffice_retirada','patrimonio.finance.view'), -- NOSONAR
  ('backoffice_retirada','patrimonio.export'),('backoffice_retirada','patrimonio.audit.view'), -- NOSONAR
  ('supervisor','patrimonio.view'),('supervisor','patrimonio.finance.view'),('supervisor','patrimonio.export'), -- NOSONAR
  ('supervisor','patrimonio.audit.view') -- NOSONAR
) seed(role_id,permission)
where exists(select 1 from app_roles where app_roles.id=seed.role_id)
on conflict do nothing;
