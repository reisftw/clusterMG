begin;

alter table webhook_events
  add column if not exists payload_encrypted text,
  add column if not exists poll_id text,
  add column if not exists voter_identity text,
  add column if not exists selected_decision text,
  add column if not exists attempts integer not null default 0,
  add column if not exists last_attempt_at timestamptz;

create index if not exists webhook_events_poll_review_idx
  on webhook_events(poll_id, received_at)
  where status in ('RECEIVED', 'REVIEW', 'FAILED');

insert into schema_migrations(version)
values ('003_durable_vote_webhooks')
on conflict do nothing;

commit;
