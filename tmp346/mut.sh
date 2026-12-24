set -euo pipefail
sed -i "$1" apps/web/vite.config.ts; git diff --stat; git diff apps/web/vite.config.ts | grep '^[-+] '
docker build -q -f apps/bff/Dockerfile -t tooday-bff .; docker build -q -f apps/web/Dockerfile -t tooday-web .
if bun scripts/ci/check-production-images.ts tooday-bff tooday-web > /tmp/o 2>&1; then echo '## 살아남음'; else echo '## 잡음'; fi
grep -E '^[0-9]\. |^::error' /tmp/o | sed 's/^::error::/## 오류 /'
