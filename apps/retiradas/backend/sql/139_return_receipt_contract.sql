-- Retiradas: vincula o comprovante de devolucao ao contrato escolhido.
-- Rollback da aplicacao permanece compativel porque todas as colunas sao opcionais.
alter table if exists service_order_return_receipts
	add column if not exists contract_id text,
	add column if not exists contract_number text,
	add column if not exists contract_service_id text,
	add column if not exists contract_service_name text,
	add column if not exists contract_status text;

create index if not exists service_order_return_receipts_contract_idx
	on service_order_return_receipts (client_code, contract_id, created_at desc);
