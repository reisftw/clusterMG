-- Controle auditavel dos envios diarios de agendamentos aos responsaveis.
-- Migracao aditiva, idempotente e compativel com rollback da aplicacao.
create table if not exists agendamentos_backoffice_despachos (
  dispatch_key text primary key,
  data_agendamento date not null,
  regional text not null,
  area text not null,
  destinatario_nome text not null,
  destinatario_telefone text,
  cidades jsonb not null default '[]'::jsonb,
  agendamento_ids jsonb not null default '[]'::jsonb,
  status text not null default 'NAO_ENVIADO' check (status in ('NAO_ENVIADO','ENVIADO')),
  enviado_em timestamptz,
  enviado_por_id text,
  enviado_por_nome text,
  atualizado_em timestamptz not null default now()
);
create index if not exists agendamentos_backoffice_despachos_data_idx
  on agendamentos_backoffice_despachos (data_agendamento desc, regional, area);
create table if not exists agendamentos_backoffice_despachos_historico (
  id bigserial primary key,
  dispatch_key text not null references agendamentos_backoffice_despachos(dispatch_key) on update cascade on delete cascade,
  evento text not null,
  status_anterior text,
  status_novo text,
  usuario_id text,
  usuario_nome text,
  dados jsonb not null default '{}'::jsonb,
  criado_em timestamptz not null default now()
);
create index if not exists agendamentos_backoffice_despachos_historico_idx
  on agendamentos_backoffice_despachos_historico (criado_em desc, dispatch_key);
