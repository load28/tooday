set -u
k() { kubectl -n tooday "$@"; }
sqlo() { k exec -i statefulset/postgres -- psql -U tooday -d tooday -At; }
cmd() { echo "\$ owner-command $*"; local s=$SECONDS; bun scripts/owner-command.ts "$@"; echo "=> exit $? ($((SECONDS-s))s)"; }
U=0190a000-0000-7000-8000-00000000000a
sqlo <<<"insert into audit_events(id,event,user_id,request_id) values (gen_random_uuid(),'auth_signup','$U','req-1'),(gen_random_uuid(),'auth_logout_all','$U',null)"
cmd audit-events $U
cmd drop-app-login tooday_app
cmd drop-app-login tooday_app_1
echo "== rotate to tooday_app_2"
k create secret generic bff-secrets --dry-run=client -o yaml --from-literal=DATABASE_URL=postgres://tooday_app_2:second@postgres:5432/tooday --from-literal=REDIS_URL=redis://redis:6379 | kubectl -n tooday apply -f - 2>&1 | grep -v Warning
kubectl kustomize deploy/k8s/overlays/local > /tmp/m.yaml
k delete job bff-migrate >/dev/null
kubectl apply -f /tmp/m.yaml -l app.kubernetes.io/name=bff-migrate
k wait --for=condition=complete job/bff-migrate --timeout=120s; k logs job/bff-migrate | tail -1
k rollout restart deployment/bff; k rollout status deployment/bff --timeout=200s | tail -1; sleep 42
sqlo <<<"select usename, count(*) from pg_stat_activity where usename like 'tooday_app%' group by 1"
cmd drop-app-login tooday_app_1
sqlo <<<"select rolname from pg_roles where rolname like 'tooday%' order by 1"
curl -s -w ' %{http_code}\n' localhost:3002/ready
echo "== block the current one"
cmd block-app-login tooday_app_2
sleep 3; curl -s -w ' %{http_code}\n' localhost:3002/ready
k get jobs,pods
k get job -l app.kubernetes.io/name=bff-owner-command -o jsonpath='{range .items[*]}{.spec.template.spec.containers[0].image}{"\n"}{end}'
