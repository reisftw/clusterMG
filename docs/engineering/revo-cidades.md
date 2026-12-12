# Cidades | checkpoint 12/12/2026

Branch codex/revo-cidades-inteligencia-regional, base 0d653e36. Etapa 3 isolada.

Retiradas: backend Node/PostgreSQL. Apenas leitura das fontes existentes.
hubsoftSyncProfiles.js envia a data da produção e os registros a
operationalImports.js (persistHubsoftMetaRecords). Usar o dia aplicado, não a
data de abertura, protocolo ou hora da importação. groupHubsoftMetaRecords
conta loja uma vez, mesmo com representação em agentes. Somar LOJA, AA,
RETIRADA e REGIONAL no município, sem desmembrar canais na interface.
Churn M-1: service_order_cancellation_records e service_order_cancellation_competencies
da sincronização horária. Não inferir zero de uma carga ausente.

Implementado: backend/api/src/serviceOrders/cities, montagem em app.js,
frontend/src/modules/serviceOrders/cities, Sidebar e router. Apenas Retiradas.
O relatório consulta rawDays das metas por empresa e dia; o total inclui os
não classificados reconhecidos na fonte. Sem cruzar número de OS ou contrato.
Execuções completas D0/D-1 e loja: última por fonte/dia aplicado. Itens ativos
podem apontar para execução anterior do mesmo perfil/dia. Conferir quantidade
única e total aplicado antes de atribuir. Saldo não atribuído permanece no geral.
Cancelamentos: somente FTTH SEMPRE e ONNET da competência anterior. Mapa: médias de
coordenadas do Maps para grupos de pelo menos cinco locais. Atualização da
tela a cada minuto e no retorno do foco, sem alterar periodicidade dos jobs.

Migração 142 aditiva: eventos por competência e permissões RBAC. Não aplicada
manualmente. Rollback pela versão anterior, preservando tabela e auditoria;
revogar concessões exclusivas do módulo se necessário. Não restaurar o banco.

Leitura em 12/12/2026, produção sem escrita: dezembro 1491, novembro 4398 FTTH (4577 brutos).
Sem vínculo seguro: 4 entregas e 2 cancelamentos FTTH. Dia 2: loja 42 aplicadas
e 41 únicas. Carmópolis de Minas em duas regionais. Não inferir vínculos.
Na ausência de rodada diária, consultar auditorias aplicadas por dia e fonte,
conforme groupRecordsBySourceDate; aceitar apenas volume coincidente com metas.
Leitura de maio/2026: 3077 entregas, 169 sem conciliação municipal confirmada.
O teste de leitura não executou SQL da nova tabela. Testes locais: 9 testes
node --test, ESLint dirigido, contrato de rollback e build Vite. Pendentes:
execução integrada da migration no ambiente de validação, validação visual,
CI final, revisão, publicação e aferição pós-deploy.
