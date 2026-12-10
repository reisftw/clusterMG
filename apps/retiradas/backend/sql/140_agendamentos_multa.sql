-- Retiradas: encerramento por multa sem contabilizacao como entrega/meta.
-- Rollback compativel: a aplicacao anterior ignora o novo status; antes de
-- remover a constraint, converta os registros Multa conforme decisao operacional.

alter table agendamentos drop constraint if exists agendamentos_status_check;
alter table agendamentos add constraint agendamentos_status_check
  check (status is null or status in (
    'Aguardando dia','Enviado ao tecnico','Entregue','Concluido',
    'Nao recolhido','Aguardando recontato','Aguardando cliente','Cancelado','Multa'
  ));

create index if not exists agendamentos_multa_data_idx
  on agendamentos (data, status) where status = 'Multa';
