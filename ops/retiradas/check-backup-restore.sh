#!/usr/bin/env bash
# Recovery drill only. No listener or use of the production database.
umask 077
set -euo pipefail
export PATH=/usr/lib/postgresql/16/bin:/usr/bin:/bin
shopt -s nullglob
files=(/opt/retiradas/backups/postgres/retiradas-*.dump.age)
[[ ${#files[@]} == 1 && $EUID == 0 ]]
f=${files[0]}
[[ -f "$f" && ! -L "$f" && -s "$f" ]]
test "$(stat -c%s "$f")" = "$(jq -er .sizeBytes "$f.json")"
idfile=$(grep '^DB_BACKUP_AGE_IDENTITY_FILE=' /etc/retiradas/api.env |cut -d= -f2- | tr -d "\"'")
test -s "$idfile"
test "$(df -B1 --output=avail /var/tmp|tail -1)" -gt 30000000000
d=$(mktemp -d /var/tmp/revo-recovery.XXXXXXXX)
test "$(realpath "$d")" = "$d"
[[ $d =~ ^/var/tmp/revo-recovery\.[A-Za-z0-9]{8}$ ]]
pg(){ /usr/sbin/runuser -u postgres -- env PATH="$PATH" PGHOST="$d" PGPORT=56337 PGDATABASE=postgres PGUSER=postgres nice -n 17 ionice -c3 "$@"; }
cleanup(){
if test -e "$d/pg/postmaster.pid";then pg pg_ctl -D "$d/pg" -m fast -w stop;fi
if test ! -e "$d/pg/postmaster.pid" && [[ $(realpath "$d") == "$d" && "$d" =~ ^/var/tmp/revo-recovery\.[A-Za-z0-9]{8}$ ]];then rm -r --one-file-system -- "$d";fi
}
trap cleanup EXIT
chown postgres:postgres "$d"
start=$(date +%s)
echo "age_seconds=$((start-$(stat -c %Y "$f")))"
cd /var/tmp
pg initdb -D "$d/pg" --encoding=UTF8 --locale=C.UTF-8 --auth-local=peer --auth-host=reject >/dev/null
pg pg_ctl -D "$d/pg" -l "$d/server.log" -o "-p 56337 -k $d -c listen_addresses='' -c shared_buffers=64MB -c maintenance_work_mem=64MB -c max_parallel_workers=0 -c autovacuum=off" -w start
test "$(pg psql -XAt -h "$d" -p 56337 -d postgres -c 'show data_directory')" = "$d/pg"
pg createdb -h "$d" -p 56337 revo_restore
if ! age -d -i "$idfile" "$f" | pg pg_restore -h "$d" -p 56337 -d revo_restore --no-owner --no-acl --exit-on-error 2>"$d/restore.log";then
echo "Recovery failed during decryption or restore" >&2
exit 1
fi
pg psql -XAt -h "$d" -p 56337 -d revo_restore -v ON_ERROR_STOP=1 <<'SQL'
select pg_database_size(current_database()),count(*) from pg_stat_user_tables;
select count(*),count(*) filter(where module='acompanhamento_config') from audit_logs;
select count(*) from ordens_servico;
select count(*) from app_documents;
select count(*) from pg_index where not indisvalid;
select max(version) from schema_migrations;
DO $check$
BEGIN
  IF EXISTS (SELECT FROM pg_index WHERE NOT indisvalid)
     OR NOT EXISTS (SELECT FROM audit_logs)
     OR NOT EXISTS (SELECT FROM ordens_servico)
     OR NOT EXISTS (SELECT FROM app_documents) THEN
    RAISE EXCEPTION 'Incomplete recovery';
  END IF;
END; $check$;
SQL
echo "seconds=$(($(date +%s)-start))"
