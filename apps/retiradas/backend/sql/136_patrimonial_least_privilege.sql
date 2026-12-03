-- Retiradas: corrige privilegios patrimoniais ja aplicados em ambientes existentes.
-- Rollback: reinsira explicitamente apenas a permissao aprovada para o perfil afetado.

delete from app_role_permissions
where role_id in ('backoffice_retirada', 'supervisor') -- NOSONAR: papeis repetidos mantem a migration declarativa e auditavel.
  and permission in (
    'patrimonio.values.manage',
    'patrimonio.catalog.manage',
    'patrimonio.goals.manage',
    'patrimonio.manage'
  );

insert into app_role_permissions(role_id, permission)
select seed.role_id, seed.permission
from (values
  ('backoffice_retirada', 'patrimonio.view'),
  ('backoffice_retirada', 'patrimonio.finance.view'),
  ('backoffice_retirada', 'patrimonio.export'),
  ('backoffice_retirada', 'patrimonio.audit.view'),
  ('supervisor', 'patrimonio.view'),
  ('supervisor', 'patrimonio.finance.view'),
  ('supervisor', 'patrimonio.export'),
  ('supervisor', 'patrimonio.audit.view')
) seed(role_id, permission)
where exists(select 1 from app_roles where app_roles.id = seed.role_id)
on conflict do nothing;
