set -u
cd "$(dirname "$0")/../apps/bff"
label=$1; url=$2; secs=${3:-12}
export NODE_ENV=production BFF_PORT=3900 BFF_ALLOWED_ORIGINS=https://web.example.com BFF_TRUSTED_PROXY_HOPS=1 BFF_JWT_SECRET=$(head -c32 /dev/urandom | xxd -p -c64) BFF_EMAIL_HASH_SECRET=$(head -c32 /dev/urandom | xxd -p -c64) DATABASE_URL=$LAB_DATABASE_URL REDIS_URL=$url
echo "=== $label"
start=$(date +%s%3N)
bun src/index.ts > /tmp/boot.log 2>&1 & pid=$!
ready=-
for i in $(seq 1 200); do
  code=$(curl -s -o /tmp/ready.json -w '%{http_code}' localhost:3900/ready 2>/dev/null)
  [ "$code" = 200 ] && { ready="$(( $(date +%s%3N) - start ))ms"; break; }
  kill -0 $pid 2>/dev/null || break
  sleep 0.1
done
echo "ready after: $ready  body: $(cat /tmp/ready.json 2>/dev/null)"
if kill -0 $pid 2>/dev/null; then
  H=(-s -H 'content-type: application/json' -H 'origin: https://web.example.com' -H 'x-client: native')
  mail="a$RANDOM@test.dev"
  echo "signup: $(curl "${H[@]}" -w ' HTTP %{http_code} %{time_total}s' -d "{\"email\":\"$mail\",\"password\":\"correct-horse-battery-9\",\"name\":\"n\"}" localhost:3900/trpc/auth.signup | cut -c1-260)"
  echo "login : $(curl "${H[@]}" -w ' HTTP %{http_code} %{time_total}s' -d "{\"email\":\"$mail\",\"password\":\"correct-horse-battery-9\"}" localhost:3900/trpc/auth.login | cut -c1-260)"
  sleep $secs
  echo "ready later: $(curl -s -w ' %{http_code}' localhost:3900/ready)"
  kill -TERM $pid
fi
wait $pid; echo "exit code: $?"
grep -v '"message":"request"' /tmp/boot.log | cut -c1-330
rm -f /tmp/ready.json
