# REVO | Etapa 3 | 12/12/2026

## Atualização 12/12, PR 141

Consulta pontual pré-release: HTTP 200 MISS 2,448 s (tempo total do
cliente, não P95); health ok. SSH de diagnóstico recusado. Compacto lê
36 documentos, contagens de três coleções e configuração em paralelo.
Server-Timing snapshot mede espera do MISS incluindo construção compartilhada,
não tempo SQL. Cache estático expira por TTL, separado do resumo.
Auditoria raiz: 2 altas para 0, 5 moderadas restantes. XLSX sintético
gravado e lido após npm ci isolado. Operação: lock regenerado com npm
11.19.1 após falha EUSAGE no Linux. Sem publicação de Operação.
Não há série pós-release. Manter bloqueio até validações completas.

Impacto antes dos ajustes de dependências: raiz Retiradas/Mercado usa
ExcelJS; limitar a substituição ao unzipper transitivo e testar leitura XLSX.
Operação frontend: atualizar DOMPurify transitivo no lock para o gate de
segurança, sem alterar APIs ou publicar Operação. Reverter os manifests
e locks juntos em caso de incompatibilidade. Sem alteração de banco.

Base 0d653e36. Parcial, bloqueado para produção. Sem publicação.

## Fase 1 | Referência fornecida, não medida nesta execução

17.556 requisições/24h, 69.677 SQL, zero erros SQL e 5xx, 49 erros 4xx
operacionais, pool com espera máxima de 2.020,4 ms. Média 179,18 ms,
P95 global 501 a 1.000 ms, P99 2.500 ms. HubSoft 1.192 ms.
Falta correlacionar contagens por rota, cache, pool e horários dos jobs.

## Fase 2 | Em andamento

P1: GET /api/public/static/dashboard, P95 informado 16.729 ms, amostra
pequena. A rota em app.js fazia uma construção por MISS, sem compartilhar
requisições simultâneas. Isto não demonstra a causa do P95 observado.
publicSnapshotReader.js compartilha somente leituras públicas simultâneas
do dashboard no mesmo processo, separando compacto e completo. Sem alterar
TTL, SQL, permissões, variáveis ou contratos. Erros liberam a próxima tentativa.

Indicador | Antes | Depois | Ganho
---|---:|---:|---:
Construções para 50 MISS simultâneos do mesmo formato | 50 pelo fluxo anterior | 1 em teste sintético | 98% nesse cenário
P95 real da rota | 16.729 ms informado | não medido | indeterminado

14 testes passaram via node --test em apps/retiradas/backend/api/src:
publicSnapshotReader.test.js, publicDashboard.performance.test.js e
hubsoftSyncProfiles.resilience.test.js. Concorrências 5/10/25/50 em memória,
não carga HTTP. CPU, memória, SQL e tráfego ainda não medidos.

Próximo: medir HIT/MISS e tempo das dependências de buildCompactDashboardDomain
em ambiente isolado. Conferir invalidação durante reconstrução e tempo limite.
P1 HubSoft: hubsoftSyncProfiles.js já tem exclusão por perfil e renovação
de bloqueios. Correlacionar execuções, expirações e erros antes de mudar
retries. Não houve alteração dos jobs. Continuar demais rotas e fases 3–14
do pedido original, incluindo segurança, build, CI e PR.

Rollback: reverter o commit da leitura pública, sem migração. Após eventual
release autorizada conferir saúde, conteúdo nos dois formatos, idade do cache,
erros e percentis sob volume comparável. Sem carga em produção.
