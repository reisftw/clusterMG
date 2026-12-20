# Retiradas: auditoria de midias (153)

Escopo: somente audit_logs de acompanhamento_config/painel no Retiradas.
Mercado compartilha o banco, mas nao escreve ou le esse historico. Nao altera
app_documents, TV, regras de acesso, agendadores ou conteudo de arquivos.
A aplicacao continua lendo eventos antigos sem referencias. Para consultas
SQL externas usar audit_read_media(id,false,before_data) e
audit_read_media(id,true,after_data) para recuperar os documentos completos.
Os tres objetos audit_logs, audit_media e audit_media_links devem ser incluidos
juntos no backup. Nao conceder acesso publico aos arquivos.

## Publicacao revisada

1. Confirmar migracao 029, PostgreSQL 16, permissao do usuario da aplicacao
   nas novas tabelas e funcoes, ausencia de outro escritor de auditoria
   usando uma versao anterior e backup verificado. Validar em banco isolado
   com psql -X -v ON_ERROR_STOP=1 -f sql-tools/audit_media.test.sql apos 153.
2. Publicar pelo fluxo oficial. A migracao 153 so cria recursos adicionais.
   Confirmar listagem e detalhe de auditoria com usuario autorizado e comparar
   uma edicao com som e anuncios. Nao alterar os documentos da TV no teste.
3. Somente apos confirmar o leitor novo, no backend e com backup semanal
   verificado, executar psql -X -v ON_ERROR_STOP=1 -f sql-tools/backfill_audit_media.sql
   na base Retiradas durante a manutencao aprovada. Nao ha exclusao de eventos.
   A conversao valida os dois JSONB antes de alterar cada linha; divergencia
   cancela a transacao. Repetir deve registrar zero conversoes.
4. Comparar contagens, conteudo reconstruido e espaco conjunto das tres
   tabelas. Espaco liberado para reuso nao implica reducao fisica imediata.
   Para devolver ao disco usar manutencao online aprovada, nunca VACUUM FULL
   em horario de operacao. Registrar SHA, operador, horario, backup, versao
   153 e resultado da verificacao no registro da publicacao.

## Reversao

Antes de voltar ao leitor anterior, suspender escritas de configuracao
no procedimento de reversao e reidratar os dois campos na mesma transacao.
Manter arquivos e tabelas adicionais. Nao restaurar o banco inteiro.

```sql
BEGIN;
SET LOCAL lock_timeout='500ms';
LOCK TABLE audit_media_links IN SHARE ROW EXCLUSIVE MODE;
UPDATE audit_logs a SET
  before_data=audit_read_media(id,false,before_data),
  after_data=audit_read_media(id,true,after_data)
WHERE EXISTS (SELECT FROM audit_media_links l WHERE l.event_id=a.id);
DELETE FROM audit_media_links l USING audit_logs a
 WHERE l.event_id=a.id AND a.module='acompanhamento_config'
 AND a.entity=a.module AND a.record_id='painel';
COMMIT;
```
