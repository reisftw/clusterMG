-- Evolucao operacional de agendamentos: recontato, responsabilidade,
-- historico auditavel e conciliacao segura. Migration aditiva e idempotente.

alter table agendamentos drop constraint if exists agendamentos_status_check;
alter table agendamentos add constraint agendamentos_status_check
  check (status is null or status in (
    'Aguardando dia','Enviado ao tecnico','Entregue','Concluido',
    'Nao recolhido','Aguardando recontato','Aguardando cliente','Cancelado'
  ));

alter table agendamentos add column if not exists contrato text;
alter table agendamentos add column if not exists data_original date;
alter table agendamentos add column if not exists tentativa_retirada int not null default 1;
alter table agendamentos add column if not exists tentativas_contato int not null default 0;
alter table agendamentos add column if not exists responsavel_id text;
alter table agendamentos add column if not exists responsavel_nome text;
alter table agendamentos add column if not exists assumido_em timestamptz;
alter table agendamentos add column if not exists recontato_em timestamptz;
alter table agendamentos add column if not exists ultimo_contato_em timestamptz;
alter table agendamentos add column if not exists ultimo_contato_canal text;
alter table agendamentos add column if not exists whatsapp_aberto_em timestamptz;
alter table agendamentos add column if not exists sla_limite_em timestamptz;
alter table agendamentos add column if not exists ultima_atividade_em timestamptz;
alter table agendamentos add column if not exists conclusao_automatica boolean not null default false;
alter table agendamentos add column if not exists conclusao_evidencia jsonb;
alter table agendamentos add column if not exists lock_version int not null default 0;

update agendamentos set data_original = data where data_original is null;

create index if not exists agendamentos_status_recontato_idx
  on agendamentos (status, sla_limite_em, recontato_em);
create index if not exists agendamentos_responsavel_idx
  on agendamentos (responsavel_id, status);
create index if not exists agendamentos_busca_operacional_idx
  on agendamentos (codigo_cliente, os, contrato);

create table if not exists agendamentos_historico (
  id bigserial primary key,
  agendamento_id text not null references agendamentos(id) on update cascade on delete cascade,
  evento text not null,
  status_anterior text,
  status_novo text,
  usuario_id text,
  usuario_nome text,
  origem text not null default 'manual',
  canal text,
  motivo text,
  dados jsonb not null default '{}'::jsonb,
  criado_em timestamptz not null default now()
);

create index if not exists agendamentos_historico_agendamento_idx
  on agendamentos_historico (agendamento_id, criado_em desc);
create index if not exists agendamentos_historico_evento_idx
  on agendamentos_historico (evento, criado_em desc);

insert into agendamentos_historico
  (agendamento_id, evento, status_novo, origem, motivo, criado_em)
select a.id, 'HISTORICO_INICIAL', a.status, 'migration',
       'Registro existente incorporado ao historico operacional',
       coalesce(a.criado_em, a.created_at, now())
  from agendamentos a
 where not exists (
   select 1 from agendamentos_historico h where h.agendamento_id = a.id
 );
