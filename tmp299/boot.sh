#!/usr/bin/env bash
set -uo pipefail
new="$PWD"; old=/tmp/old
overlay="$(grep -oE '^      - (NODE_ENV|BFF_[A-Z_]+)=.*' deploy/k8s/overlays/production/kustomization.yaml | sed 's/^      - //' | grep -vE 'BFF_(PUBLIC|INTERNAL)_URL|ALLOWED_ORIGINS|REQUIRE_TLS')"
a="$(openssl rand -hex 32)"; b="$(openssl rand -hex 32)"; c="$(openssl rand -hex 32)"
changed=(BFF_REFRESH_REUSE_GRACE_MS=1234 BFF_EXPECTED_REPLICAS=5 BFF_QUOTA_TASKS_PER_USER=77 BFF_QUOTA_PROJECTS_PER_USER=7 "BFF_JWT_SECRET=$a" "BFF_JWT_SECRET_PREVIOUS=$b")
mapfile -t prod < <(echo "$overlay")
prod+=(BFF_ALLOWED_ORIGINS=https://app.example.com "BFF_JWT_SECRET=$a" "BFF_EMAIL_HASH_SECRET=$c")
redis=(REDIS_URL=redis://localhost:6379)
clean() { grep -a PROBE | sed -E 's/"?(time|timestamp|ts)"?[:=]"?[^", ]+"?,?//g; s/^[0-9TZ:.+-]+ //' ; }
boot() {
  local tree="$1"; shift
  (cd "$tree/apps/bff" && env DATABASE_URL="$PG" "$@" timeout -s TERM 8 bun src/index.ts > /tmp/boot.log 2>&1)
  grep -aq server_started /tmp/boot.log || { echo "기동 실패"; tail -5 /tmp/boot.log; }
  clean < /tmp/boot.log
}
revoke() {
  local tree="$1"; shift
  (cd "$tree/apps/bff" && env DATABASE_URL="$PG" "$@" timeout 20 bun src/revoke-user-sessions.ts 00000000-0000-7000-8000-000000000001 > /tmp/revoke.log 2>&1)
  grep -aoq revoke_user_sessions_user_not_found /tmp/revoke.log || { echo "폐기 명령이 예상과 다름"; tail -5 /tmp/revoke.log; }
  clean < /tmp/revoke.log
}
both() {
  local name="$1" run="$2"; shift 2
  "$run" "$old" "$@" > /tmp/o.txt; "$run" "$new" "$@" > /tmp/n.txt
  echo "== $name"; cat /tmp/n.txt
  if diff /tmp/o.txt /tmp/n.txt; then echo "main과 같음 ($(wc -l < /tmp/n.txt)줄)"; else echo "main과 다름"; failed=1; fi
}
failed=0
both "개발 기본값, Redis 없음" boot
both "개발 기본값, Redis" boot "${redis[@]}"
both "운영 overlay 값, Redis" boot "${prod[@]}" "${redis[@]}"
both "운영 overlay 값과 이전 키, Redis" boot "${prod[@]}" "${redis[@]}" "BFF_JWT_SECRET_PREVIOUS=$b"
both "바꾼 값, Redis 없음" boot "${changed[@]}"
both "바꾼 값, Redis" boot "${changed[@]}" "${redis[@]}"
both "폐기 명령, 기본값, Redis 없음" revoke
both "폐기 명령, 바꾼 값, Redis" revoke "${changed[@]}" "${redis[@]}"
exit $failed
