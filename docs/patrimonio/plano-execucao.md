# Central patrimonial - plano de execucao

Ambiente exclusivo: `homolog.retiradas.tech`. Producao nao participa desta entrega.

1. Preservar banco, configuracoes e snapshot atual da homologacao.
2. Aplicar estrutura aditiva para catalogo, aliases, ativos, fila, auditoria e metas.
3. Normalizar modelos e classificar tecnologia com evidencia e confianca.
4. Processar a fila HubSoft em leitura, com checkpoint, backoff e limite de concorrencia.
5. Publicar catalogo, edicao em massa, clientes, ficha, regionais, aging e conciliacao.
6. Integrar recuperacoes, loja, agendamentos e eventos sem dupla contabilizacao.
7. Publicar relatorios, exportacoes e controles administrativos.
8. Executar testes, build, verificacao de seguranca, performance e smoke externo.
9. Registrar evidencias e procedimento de rollback.

Rollback: restaurar o symlink/build anterior, o diretorio backend preservado e, se necessario,
o dump criado antes da migration. A migration e aditiva e nao exige reversao destrutiva.

