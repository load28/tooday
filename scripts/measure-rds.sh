set -u
export PGPASSWORD="$DBPASS"
admin() { psql -h localhost -U postgres -v ON_ERROR_STOP=1 -At "$@"; }
admin -d postgres -c "drop database if exists rds" -c "drop role if exists rds_master" -c "create role rds_master login createrole createdb password '$DBPASS'" -c "create database rds owner rds_master"
echo "== tooday_app exists before: $(admin -d postgres -c "select count(*) from pg_roles where rolname='tooday_app'")"
cd apps/bff
url() { echo "postgres://$1:$DBPASS@localhost:5432/rds"; }
export NODE_ENV=production REDIS_URL=redis://localhost:6379 BFF_ALLOWED_ORIGINS=https://web.example.com BFF_TRUSTED_PROXY_HOPS=1
export BFF_JWT_SECRET=$(openssl rand -hex 32) BFF_EMAIL_HASH_SECRET=$(openssl rand -hex 32)
boot() {
  echo "== boot as $1"
  DATABASE_URL="$(url "$1")" timeout -s TERM 12 bun src/index.ts > /tmp/boot.log 2>&1 & pid=$!
  sleep 5; curl -s -o /dev/null -w 'readyz %{http_code}\n' localhost:8787/readyz; curl -s -o /dev/null -w 'readyz3000 %{http_code}\n' localhost:3000/readyz
  wait $pid; echo "exit $?"; cat /tmp/boot.log
}
echo "== migrate as rds_master"; DATABASE_URL="$(url rds_master)" bun src/migrate.ts; echo "exit $?"
psql "$(url rds_master)" -c '\dp' -c '\drg'
boot rds_master
psql "$(url rds_master)" -v ON_ERROR_STOP=1 -c "create role rds_app login password '$DBPASS'" -c "grant tooday_app to rds_app"
boot rds_app
echo "== without select on kysely_migration"; psql "$(url rds_master)" -c "revoke select on kysely_migration from tooday_app"
boot rds_app
