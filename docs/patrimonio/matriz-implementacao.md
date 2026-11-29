# Central patrimonial - matriz de implementacao

| ID | Descricao | Prioridade | Status inicial | Camadas | Evidencia / status final |
| --- | --- | --- | --- | --- | --- |
| PAT-001 | Catalogo normalizado e aliases | P0 | Parcial | Banco, API, UI | Validado em homologacao: catalogo e aliases persistentes |
| PAT-002 | Classificacao AX, AC, FAST e desconhecidos | P0 | Com falhas | API, dados, testes | 9.507 ativos elegiveis; classificacao tecnica e override manual ativos |
| PAT-003 | Valores, depreciacao e historico | P0 | Parcial | Banco, API, UI | Valores por modelo/tecnologia/categoria e historico persistentes |
| PAT-004 | Fila HubSoft persistente | P0 | Nao implementado | Banco, worker, API | Ativa em homologacao, lotes de 50 e backoff persistente |
| PAT-005 | Integridade e conciliacao | P0 | Parcial | Banco, integracoes | Concluido e validado em homologacao: movimentos HubSoft possuem chave unica, produtos deduplicados e eventos idempotentes; itens sem identidade permanecem explicitamente nao conciliados |
| PAT-006 | Dashboard executivo | P1 | Parcial | API, UI | Publicado em homologacao com indicadores e atualizacao automatica |
| PAT-007 | Central de clientes e ficha | P1 | Nao implementado | API, UI, RBAC | Publicado em homologacao |
| PAT-008 | Regionais, cidades, bairros e aging | P1 | Parcial | API, UI | Base unificada em `patrimonial_assets`; rankings de tecnologia, regional, cidade e aging direcionam para a carteira filtrada. `order_opened_at` preserva a data operacional da O.S.; backfill do snapshot em homologacao ainda em execucao. |
| PAT-009 | Mapa patrimonial e mapas existentes | P1 | Nao implementado | API, UI | Mapa publicado; homologacao sem coordenadas de origem; Maps exibe resumo patrimonial |
| PAT-010 | Match, acompanhamento e agendamentos | P1 | Parcial | Eventos, API | Em auditoria |
| PAT-011 | Recuperacoes, loja e reutilizacao | P1 | Parcial | Banco, API, UI | Custodia HubSoft publicada: retirada cliente-tecnico permanece em bolsa; retorno a local de estoque muda para estoque da empresa; insumos nao inflam o patrimonio |
| PAT-012 | Movimentacoes, balanco e snapshots | P1 | Parcial | Banco, API, UI | Razao, balanco e snapshot diario publicados |
| PAT-013 | Priorizacao, metas e ROI | P2 | Nao implementado | Banco, API, UI | Priorizacao e metas publicadas; ROI depende de custos reais |
| PAT-014 | Mercado e Retorninho | P2 | Nao implementado | Contratos | Pendente |
| PAT-015 | Relatorios e exportacoes | P1 | Nao implementado | API, UI | CSV, XLSX e PDF executivo validados em homologacao |
| PAT-016 | RBAC e auditoria | P1 | Parcial | API, banco, testes | Em implementacao |
| PAT-017 | Atualizacao automatica | P1 | Parcial | Worker, UI | Fila incremental sincroniza movimentacoes do mes; ficha permite releitura anual sob demanda e recebe atualizacao em tempo real |
| PAT-018 | Qualidade, seguranca e performance | P0 | Parcial | Testes, observabilidade | Em execucao |

Esta matriz deve ser atualizada somente com evidencia executada em homologacao.

## Fonte unica dos indicadores

- A visao executiva, a central de clientes, o inventario, o mapa e os relatorios consultam `patrimonial_assets`.
- O snapshot externo continua sendo uma fonte de sincronizacao e recuperacao, mas nao calcula totais paralelos para a interface.
- Versao validada em homologacao: `015754b`; 9.507 equipamentos e 8.133 clientes na mesma consulta persistida.
- A migracao `135_patrimonial_order_aging.sql` e aditiva e preserva a data de abertura da O.S. para o aging operacional.

## Evidencia de conciliacao HubSoft

- Ambiente: homologacao.
- Movimento validado: `2513207`.
- O.S. vinculada: `3404739`.
- Cliente HubSoft: `558714` / codigo `538253`.
- Destino de custodia: `Ak Engenharia 12`.
- Equipamento contabilizavel: `ONU HUAWEI EG8145V5`, quantidade 1.
- Itens preservados somente como evidencia: conector, cordao optico e PTO.
- Resultado: evidencia persistida e idempotente; equipamento permanece `UNRESOLVED` porque o snapshot da homologacao nao possui identidade fisica (MAC, serial ou ID do equipamento) para esse cliente. Nenhum ativo ficticio foi criado.
