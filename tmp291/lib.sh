set -uo pipefail
kubectl config set-context --current > /dev/null 2>&1
K="kubectl -n tooday"
PW="walk-$(openssl rand -hex 8)"
signup() { curl -s -c /tmp/jar$1 -o /dev/null -w '가입 %{http_code}\n' -H 'content-type: application/json' -H 'origin: http://localhost:3000' -d "{\"email\":\"$2\",\"password\":\"$PW\",\"name\":\"probe\"}" localhost:3002/trpc/auth.signup; }
ssr() { curl -s -L -m 40 -b /tmp/jar$1 -o /tmp/ssr.html -w 'SSR %{http_code}' localhost:3000/today; echo " 이메일 보임 $(grep -c "$2" /tmp/ssr.html)"; }
