#!/usr/bin/env bash
# bff 전체 테스트를 실제 PostgreSQL·Redis에 붙여 돌리고, skip·todo가 1건이라도 있으면 실패한다 (T052 B).
# Redis 통합 테스트는 REDIS_TEST_URL이 없으면 조용히 skip되므로, "skip 0"을 단언해야 실제로 돌았다고 말할 수 있다.
# (PostgreSQL 테스트는 DB에 붙지 못하면 skip하지 않고 실패한다.)
#
# PG_TEST_URL은 테스트가 매번 TRUNCATE하는 버리는 전용 DB여야 한다(운영·개발 DB 금지).
# 사용: PG_TEST_URL=postgres://... REDIS_TEST_URL=redis://... scripts/ci/bff-test-no-skip.sh
set -euo pipefail

: "${PG_TEST_URL:?PG_TEST_URL(버리는 전용 PostgreSQL DB)이 필요하다}"
: "${REDIS_TEST_URL:?REDIS_TEST_URL이 필요하다}"

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
log="$(mktemp)"
trap 'rm -f "$log"' EXIT

set +e
(cd "$root/apps/bff" && bun test src) 2>&1 | tee "$log"
status=${PIPESTATUS[0]}
set -e

# bun test 요약 줄: " 379 pass", " 2 skip", " 0 fail", " 1 todo" (0건인 skip·todo 줄은 생략된다)
count() { grep -Eo "^[[:space:]]*[0-9]+ $1\$" "$log" | tail -n 1 | tr -dc '0-9' || true; }
pass="$(count pass)"
fail="$(count fail)"
skip="$(count skip)"
todo="$(count todo)"
pass="${pass:-0}" fail="${fail:-0}" skip="${skip:-0}" todo="${todo:-0}"

summary="bff: ${pass} pass / ${skip} skip / ${todo} todo / ${fail} fail (exit ${status})"
echo "$summary"
if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
  {
    echo "### bff 테스트 (PostgreSQL·Redis 포함)"
    echo
    echo "| pass | skip | todo | fail | exit |"
    echo "|---:|---:|---:|---:|---:|"
    echo "| ${pass} | ${skip} | ${todo} | ${fail} | ${status} |"
  } >>"$GITHUB_STEP_SUMMARY"
fi

if [[ "$status" -ne 0 ]]; then
  echo "::error::bff 테스트 실패 — ${summary}"
  exit "$status"
fi
if [[ "$pass" -eq 0 ]]; then
  echo "::error::bff 테스트 요약을 읽지 못했다(pass 0) — bun test 출력 형식을 확인할 것"
  exit 1
fi
if [[ "$skip" -ne 0 || "$todo" -ne 0 ]]; then
  echo "::error::bff 테스트에 skip/todo가 있다 — 통합 테스트가 실제로 돌지 않았다. ${summary}"
  grep -E '^\((skip|todo)\)' "$log" || true
  exit 1
fi
