set -uo pipefail
IDV=-1
check() { # 이름 웹이미지
  n=$1; db=chk_$(echo "$n" | tr -c 'a-z0-9\n' _)
  docker exec $PGC psql -U postgres -qc "create database $db" >/dev/null
  DATABASE_URL=postgres://postgres:postgres@localhost:5432/$db REDIS_URL=redis://localhost:6379 bun scripts/ci/check-production-images.ts tooday-bff $2 > /tmp/o 2>&1; c=$?
  echo "## [$n] 종료 $c"; grep -E '^[0-9]\. |^::error' /tmp/o | sed 's/^::error::/   오류 /' | grep -E '^5|오류' | cut -c1-260 | head -${3:-6}; echo "   오류 수 $(grep -c '^::error' /tmp/o)"
}
derive() { printf 'FROM tooday-web\nUSER root\nRUN %s\nUSER node\n' "$2" | docker build -q -t "$1" - >/dev/null || echo "빌드 실패 $1"; }
