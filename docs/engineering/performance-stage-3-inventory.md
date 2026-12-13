# Etapa 3.0 | Retiradas | 13/12/2026

Complemento de performance-stage-3.md. Base 67557e6d, retomada de 1f558e04 em branch isolada.
Desde a pausa: Cidades (#142–143, #145), dashboard (#144, #146–147), agendamentos (#148) e ranking (#149). Preservados os contratos do painel, agendamentos, permissões e cálculo de metas. Sem migração nova ou publicação de Operação.

## Evidência e limites

- HTTP pré-publicação: dashboard público estático, 433012 bytes, MISS 1921 ms e HIT 56 ms, ambos 200. Duas leituras não estimam P95. O P95 anterior de 16,7 s com amostra pequena não prova regressão. Separar no acompanhamento HIT/MISS, duração no servidor e latência de rede.
- Leitor sintético: 50 consumidores simultâneos idênticos, uma construção. Não é benchmark de produção. Falha libera a próxima tentativa; invalidação impede que um resultado antigo substitua o novo.
- Cidades, visão geral sem fechamento: antes duas leituras completas de sete consultas à fonte, agora seis atuais e quatro anteriores (14 para 10, -28,6%, sem controle transacional e duas verificações de fechamento). Dados geográficos completos para mapa e fechamento. Conexão liberada antes de gerar arquivos. Métricas de operação cidades: resumo, indicadores e com-mapa; dependem da observabilidade habilitada.
- Testes locais: 28 focados, 16 contratos. Taxa ponderada em cenário sintético 55%, loja fora do percentual, metas herdadas, correções retroativas, Excel e finalização PDF. Não houve conciliação de dados reais por município.
- HubSoft: verificados limite concorrente e retentativas transitórias com testes, sem disparar jobs reais ou alterar frequência. Não atesta execução de cada rotina externa. Falha transitória na tela Cidades preserva resultado do mesmo endereço com aviso; não utilizar como garantia de atualização da origem.
- Reversão: fluxo oficial do Retiradas com última versão validada. Sem edição de produção ou de dados. Sem evidência suficiente para afirmar ganhos de CPU, memória, plano SQL, PWA ou disponibilidade sustentada.

## Triagem estática

Arquivos JS/TS rastreados nas árvores abaixo antes da inclusão do novo teste. Agrupamento pelo primeiro diretório após a raiz ou modules. Colunas contam arquivos com .test., .query(, setInterval/setTimeout ou permission/rbac. Indícios para revisão, não cobertura funcional nem garantia de autorização.

| Área | Arquivos | Testes | Consulta | Timer | Permissão |
|---|---:|---:|---:|---:|---:|
| backend/api/src/agendamentoConfirmacaoAdmin | 2 | 0 | 0 | 0 | 0 |
| backend/api/src/agendamentos | 5 | 1 | 3 | 0 | 1 |
| backend/api/src/atendimento | 3 | 0 | 0 | 1 | 1 |
| backend/api/src/cvortexAdmin | 2 | 0 | 0 | 0 | 0 |
| backend/api/src/databaseBackupsAdmin | 2 | 0 | 0 | 0 | 0 |
| backend/api/src/documentos | 6 | 0 | 1 | 1 | 1 |
| backend/api/src/dtos | 5 | 0 | 0 | 0 | 0 |
| backend/api/src/emailAdmin | 2 | 0 | 0 | 0 | 0 |
| backend/api/src/equipmentInventory | 8 | 4 | 2 | 1 | 3 |
| backend/api/src/equipmentRecovery | 3 | 1 | 1 | 0 | 0 |
| backend/api/src/evidencias | 3 | 0 | 1 | 0 | 1 |
| backend/api/src/healthRealtime | 2 | 0 | 0 | 0 | 0 |
| backend/api/src/hubsoftAdmin | 2 | 0 | 0 | 0 | 0 |
| backend/api/src/logistica | 2 | 0 | 0 | 0 | 0 |
| backend/api/src/maintenance | 1 | 0 | 0 | 0 | 0 |
| backend/api/src/mapsV2 | 3 | 1 | 1 | 1 | 2 |
| backend/api/src/mensageria | 1 | 0 | 0 | 0 | 1 |
| backend/api/src/mensageriaEvolution | 3 | 1 | 0 | 1 | 1 |
| backend/api/src/mercado | 9 | 1 | 5 | 1 | 3 |
| backend/api/src/movimentacoes | 2 | 0 | 0 | 0 | 1 |
| backend/api/src/notifications | 2 | 0 | 0 | 0 | 1 |
| backend/api/src/pushNotifications | 1 | 0 | 0 | 0 | 1 |
| backend/api/src/raiz | 86 | 25 | 31 | 13 | 6 |
| backend/api/src/retorninho | 9 | 4 | 1 | 1 | 2 |
| backend/api/src/security | 2 | 0 | 0 | 0 | 0 |
| backend/api/src/seniorAdmin | 2 | 0 | 0 | 0 | 1 |
| backend/api/src/serviceOrders | 24 | 8 | 7 | 2 | 14 |
| backend/api/src/storeDeliveries | 4 | 2 | 1 | 0 | 2 |
| backend/api/src/tentativas | 6 | 2 | 3 | 2 | 3 |
| backend/api/src/webhooks | 3 | 0 | 0 | 0 | 0 |
| backend/api/src/whatsappCloud | 8 | 4 | 1 | 1 | 2 |
| backend/scripts/raiz | 26 | 3 | 18 | 2 | 2 |
| frontend/public/raiz | 1 | 0 | 0 | 1 | 0 |
| frontend/src/acertoEstoque | 6 | 1 | 0 | 1 | 0 |
| frontend/src/agenda | 5 | 0 | 0 | 0 | 1 |
| frontend/src/agendamentos | 12 | 2 | 0 | 4 | 2 |
| frontend/src/apiStatus | 2 | 0 | 0 | 1 | 0 |
| frontend/src/atendimento | 2 | 0 | 0 | 0 | 1 |
| frontend/src/auditoria | 2 | 0 | 0 | 0 | 0 |
| frontend/src/auth | 23 | 4 | 0 | 1 | 4 |
| frontend/src/backend | 51 | 51 | 0 | 1 | 8 |
| frontend/src/colaboradores | 6 | 0 | 0 | 1 | 0 |
| frontend/src/components | 27 | 4 | 1 | 3 | 7 |
| frontend/src/configuracoes | 4 | 0 | 0 | 1 | 3 |
| frontend/src/constants | 4 | 2 | 0 | 0 | 3 |
| frontend/src/context | 4 | 0 | 0 | 0 | 1 |
| frontend/src/cvortex | 2 | 0 | 0 | 0 | 0 |
| frontend/src/dashboard | 22 | 3 | 0 | 3 | 0 |
| frontend/src/databaseBackups | 2 | 0 | 0 | 0 | 2 |
| frontend/src/diario | 4 | 1 | 0 | 1 | 0 |
| frontend/src/documentos | 6 | 0 | 0 | 2 | 0 |
| frontend/src/duvidas | 3 | 0 | 0 | 0 | 1 |
| frontend/src/emailSettings | 2 | 0 | 0 | 0 | 0 |
| frontend/src/empresasTecnicos | 4 | 0 | 0 | 1 | 1 |
| frontend/src/entregasTecnicos | 2 | 0 | 0 | 0 | 0 |
| frontend/src/equipamentos | 15 | 0 | 0 | 8 | 1 |
| frontend/src/equipmentRecovery | 2 | 0 | 0 | 1 | 0 |
| frontend/src/estoqueIntegrado | 6 | 0 | 0 | 3 | 1 |
| frontend/src/estoqueOnnet | 3 | 1 | 0 | 0 | 1 |
| frontend/src/evidencias | 2 | 0 | 0 | 0 | 0 |
| frontend/src/feriados | 3 | 0 | 0 | 0 | 1 |
| frontend/src/ferias | 7 | 0 | 0 | 0 | 1 |
| frontend/src/ferramentas | 22 | 1 | 0 | 1 | 0 |
| frontend/src/hooks | 2 | 1 | 0 | 1 | 0 |
| frontend/src/hubsoft | 2 | 0 | 0 | 1 | 0 |
| frontend/src/imoveisAdministrativos | 4 | 1 | 0 | 0 | 1 |
| frontend/src/insumosAdministrativos | 4 | 0 | 0 | 0 | 1 |
| frontend/src/integracoes | 3 | 0 | 0 | 1 | 1 |
| frontend/src/logistica | 2 | 0 | 0 | 0 | 0 |
| frontend/src/maintenance | 8 | 2 | 0 | 3 | 2 |
| frontend/src/mapas | 4 | 1 | 0 | 1 | 0 |
| frontend/src/maps | 33 | 8 | 0 | 5 | 5 |
| frontend/src/mensageria | 14 | 2 | 0 | 3 | 6 |
| frontend/src/mercado | 3 | 0 | 0 | 0 | 2 |
| frontend/src/metas | 43 | 6 | 0 | 2 | 1 |
| frontend/src/movimentacoes | 5 | 1 | 0 | 1 | 0 |
| frontend/src/notificacoes | 1 | 0 | 0 | 0 | 1 |
| frontend/src/pages | 99 | 15 | 0 | 17 | 0 |
| frontend/src/raiz | 1 | 0 | 0 | 1 | 0 |
| frontend/src/ranking | 2 | 0 | 0 | 0 | 0 |
| frontend/src/regionais | 16 | 2 | 0 | 1 | 2 |
| frontend/src/relatorios | 5 | 0 | 0 | 1 | 0 |
| frontend/src/retiradas | 6 | 1 | 0 | 3 | 0 |
| frontend/src/retorninho | 2 | 0 | 0 | 1 | 1 |
| frontend/src/router | 4 | 0 | 0 | 0 | 4 |
| frontend/src/senior | 2 | 0 | 0 | 0 | 0 |
| frontend/src/serviceOrders | 13 | 0 | 0 | 7 | 6 |
| frontend/src/services | 23 | 3 | 0 | 3 | 1 |
| frontend/src/shared | 1 | 0 | 0 | 0 | 0 |
| frontend/src/storeDeliveries | 2 | 0 | 0 | 1 | 1 |
| frontend/src/tecnicosAuditoria | 3 | 0 | 0 | 2 | 2 |
| frontend/src/tentativas | 5 | 0 | 0 | 1 | 1 |
| frontend/src/test | 1 | 0 | 0 | 0 | 0 |
| frontend/src/utils | 20 | 6 | 0 | 1 | 1 |
| frontend/src/visitas | 5 | 0 | 0 | 1 | 0 |
| frontend/src/whatsappCloud | 2 | 0 | 0 | 0 | 0 |
