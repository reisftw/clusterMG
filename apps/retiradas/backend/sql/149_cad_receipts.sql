-- Retiradas only. Preflight: 149 unused, PostgreSQL, equipment_recovery_snapshots.
-- Rollback: restore previous application. Retain CAD tables and audit for recovery.
create table if not exists cad_imports(
 id bigserial primary key, filename text not null, actor text not null, digest text not null,
 started timestamptz default now(), finished timestamptz, status text not null, result jsonb not null default '{}'
);
create index if not exists cad_digest on cad_imports(digest,status);
create table if not exists cad_receipts(
 id bigserial primary key, created_at timestamptz not null default now(), batch bigint not null references cad_imports, cad text not null,
 serial text not null check(serial ~ '^[A-F0-9]{12}$'), received date not null, source jsonb not null,
 unique(serial,received,cad)
);
create index if not exists cad_by_day on cad_receipts(received desc,id desc);
create index if not exists cad_by_batch on cad_receipts(batch);
create table if not exists cad_issues(
 id bigserial primary key,batch bigint not null references cad_imports,source jsonb not null
);
create index if not exists cad_issue_batch on cad_issues(batch,id);
create table if not exists cad_orders(
 item text primary key, number text not null, serial text, closed timestamptz not null,
 info jsonb not null, receipt bigint unique references cad_receipts, reason text
);
create index if not exists cad_order_mac on cad_orders(serial,closed);
create index if not exists cad_order_number on cad_orders(number);
create index if not exists cad_order_date on cad_orders(closed desc);
create table if not exists cad_link_history(
 id bigserial primary key, item text not null, previous bigint, current_receipt bigint, changed timestamptz default now(),batch bigint
);
create or replace view cad_cases as
 select o.item as case_key,o.closed as closed_at,o.info||jsonb_build_object(
 'orderKey',o.number,'key',o.item,'number',o.number,'closed',o.closed,'serial',o.serial,
 'product',coalesce(nullif(r.source#>>'{metadata,DESCRICAO}',''),o.info->>'product'),
 'state',case when r.id is not null then 'stock' when o.serial is null then 'unknown' when o.reason is not null then 'review' else 'waiting' end,
 'cad',r.cad,'condition',r.source#>>'{metadata,STATUS}','reason',o.reason,
 'received',r.received,'days',case when o.reason is null then r.received-(o.closed at time zone 'America/Sao_Paulo')::date end,'timeline','[]'::jsonb
 ) as details from cad_orders o left join cad_receipts r on r.id=o.receipt;
create or replace view cad_events as
 select id,event_key,asset_identity,event_type,source_type,source_id,occurred_at,reference_value,depreciated_value,valuation_snapshot,payload,created_at,created_by
 from patrimonial_asset_events where event_type<>'RECOVERED_STORE' or not exists(select from cad_imports where status in ('Concluído','Com inconsistências'))
 union all
 select -r.id,'cad:'||r.id,'cad:'||r.serial||':'||r.id,'RECOVERED_STORE','CAD_XLSX',r.id::text,
 r.received::timestamp at time zone 'America/Sao_Paulo',null::numeric,null::numeric,'{}'::jsonb,
 jsonb_build_object('clientName',o.info->>'name','osNumber',o.number,'product',r.source#>>'{metadata,DESCRICAO}',
 'technician',o.info->>'tech','serial',r.serial,'cad',r.cad,'condition',r.source#>>'{metadata,STATUS}'),
 b.finished,b.actor from cad_receipts r join cad_imports b on b.id=r.batch left join cad_orders o on o.receipt=r.id;

create table if not exists cad_mac_checks(
 os text primary key,source_id text not null,checked timestamptz not null,
 items jsonb not null,status text not null,retry_at timestamptz
);
