set -u
sed -n '/^2. \*\*새 토큰/,/^3. /p' docs/operations/deployment.md | sed -n "/kubectl exec/,/redis.close/p" | sed 's/^     //' > /tmp/ping.sh
cat /tmp/ping.sh
redis() { kubectl exec -n tooday "$(kubectl get pods -n tooday -o name | grep redis | head -1)" -- redis-cli "$@"; }
redis ACL SETUSER default resetpass '>first' '>second'
for t in first second third; do echo "== $t"; echo $t | timeout 60 bash /tmp/ping.sh; echo "exit $?"; done
echo "== only the latest"; redis --no-auth-warning -a second ACL SETUSER default resetpass '>second'
for t in first second; do echo "== $t"; echo $t | timeout 60 bash /tmp/ping.sh; echo "exit $?"; done
