-- Isolated append-only history. Roll back application first; retain data for audit.
CREATE TABLE IF NOT EXISTS city_performance_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 month_key text NOT NULL CHECK (month_key ~ '^[0-9]{4}-(0[1-9]|1[012])$'),
 scope_key text NOT NULL,
 kind text NOT NULL CHECK (kind IN ('target','plan','calendar','close','reopen','alerts')),
 value jsonb NOT NULL,
 actor text NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS city_performance_lookup ON city_performance_events(kind,scope_key,month_key DESC,id DESC);

INSERT INTO app_permissions(id,section_id,section_label,feature_id,feature_label,action,sort_order,description)
VALUES
	('service_orders.cities.visao-geral.view','service_orders','Ordem de Serviço','cities_visao-geral','Cidades · Visão Geral','view',810,'Cidades · Visão Geral'),
	('service_orders.cities.regionais.view','service_orders','Ordem de Serviço','cities_regionais','Cidades · Regionais','view',811,'Cidades · Regionais'),
	('service_orders.cities.municipios.view','service_orders','Ordem de Serviço','cities_municipios','Cidades · Cidades','view',812,'Cidades · Cidades'),
	('service_orders.cities.mapa.view','service_orders','Ordem de Serviço','cities_mapa','Cidades · Mapa de Desempenho','view',813,'Cidades · Mapa de Desempenho'),
	('service_orders.cities.relatorios.view','service_orders','Ordem de Serviço','cities_relatorios','Cidades · Relatórios','view',814,'Cidades · Relatórios'),
	('service_orders.cities.configuracoes.manage','service_orders','Ordem de Serviço','cities_configuracoes','Cidades · Configurações','manage',815,'Cidades · Configurações')
ON CONFLICT DO NOTHING;
INSERT INTO app_permissions(id,section_id,section_label,feature_id,feature_label,action,sort_order,description)
VALUES
	('service_orders.cities.access.view','service_orders','Ordem de Serviço','cities_access','Cidades · Acessar módulo','view',820,'Cidades · Acessar módulo'),
	('service_orders.cities.pdf.manage','service_orders','Ordem de Serviço','cities_pdf','Cidades · Exportar PDF','manage',821,'Cidades · Exportar PDF'),
	('service_orders.cities.excel.manage','service_orders','Ordem de Serviço','cities_excel','Cidades · Exportar Excel','manage',822,'Cidades · Exportar Excel'),
	('service_orders.cities.target.manage','service_orders','Ordem de Serviço','cities_target','Cidades · Metas','manage',823,'Cidades · Metas'),
	('service_orders.cities.calendar.manage','service_orders','Ordem de Serviço','cities_calendar','Cidades · Calendário','manage',824,'Cidades · Calendário'),
	('service_orders.cities.alerts.manage','service_orders','Ordem de Serviço','cities_alerts','Cidades · Alertas','manage',825,'Cidades · Alertas'),
	('service_orders.cities.plan.manage','service_orders','Ordem de Serviço','cities_plan','Cidades · Planos','manage',826,'Cidades · Planos'),
	('service_orders.cities.close.manage','service_orders','Ordem de Serviço','cities_close','Cidades · Fechar competência','manage',827,'Cidades · Fechar competência'),
	('service_orders.cities.reopen.manage','service_orders','Ordem de Serviço','cities_reopen','Cidades · Reabrir competência','manage',828,'Cidades · Reabrir competência'),
	('service_orders.cities.audit.view','service_orders','Ordem de Serviço','cities_audit','Cidades · Auditoria','view',829,'Cidades · Auditoria'),
	('service_orders.cities.quality.view','service_orders','Ordem de Serviço','cities_quality','Cidades · Qualidade','view',830,'Cidades · Qualidade')
ON CONFLICT DO NOTHING;
INSERT INTO app_role_permissions(role_id,permission)
SELECT r.id,p.id FROM app_roles r CROSS JOIN app_permissions p
WHERE p.feature_id LIKE 'cities\_%' AND p.id LIKE 'service\_orders.cities.%' AND (r.id='admin' OR (r.id='supervisor' AND p.action='view' AND p.feature_id!='cities_audit'))
ON CONFLICT DO NOTHING;
