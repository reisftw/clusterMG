# Agendamentos: auditoria, responsabilidade e multa

## Escopo

- Produto afetado: Retiradas.
- Migração: `140_agendamentos_multa.sql`.
- O novo status `Multa` encerra a tratativa e aparece entre os concluídos do
  módulo de Agendamentos, mas não é classificado como entrega nas metas.
- A multa operacional é registrada separadamente no Diário e somada à exibição
  do acompanhamento.
- O histórico geral reúne eventos operacionais e auditorias de criação, edição
  e exclusão.

## Pré-voo

1. Confirmar backup verificado do PostgreSQL imediatamente antes da migração.
2. Confirmar CI verde em `verify:retiradas` e `test:contracts`.
3. Registrar SHA, operador, início e término da publicação.

## Recuperação dos excluídos em 10/12/2026

Executar primeiro sem `--apply` e conferir `found`, `existing` e `invalid`:

```bash
npm --prefix apps/retiradas/backend run restore:agendamentos-multas -- --date 2026-12-10
```

Após a conferência, aplicar uma única vez:

```bash
npm --prefix apps/retiradas/backend run restore:agendamentos-multas -- --date 2026-12-10 --apply
```

O comando é idempotente: registros já existentes não são recriados.

## Rollback

A aplicação anterior permanece compatível com a coluna `status`, mas não
reconhece `Multa`. Em rollback de aplicação, manter a migração e não editar os
registros automaticamente. Se a operação decidir reverter os dados, converter
explicitamente cada `Multa` para o status acordado, preservando o histórico.
