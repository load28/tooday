#!/usr/bin/env bash
set -uo pipefail
flush() { docker exec $(docker ps -q --filter publish=6379) redis-cli flushall >/dev/null; }
chrome() { flush; bun test ./scripts/signed-in-screens.test.ts 2>&1 | grep -vE "^ +at " | grep -E "^\(fail|^ *[0-9]+ (pass|fail)|rror|^[+-] |Ran" | cut -c1-260; }
case $1 in
check) bunx biome check apps packages scripts 2>&1 | grep -E "×|Found|Checked"; bun run typecheck 2>&1 | grep -E "error|Tasks:"; bun test ./scripts/check-pr-tool-steps.test.ts 2>&1 | tail -5; ls scripts | grep -i pr-
  (cd apps/web; bunx vitest run src/app/session-lost.test.ts 2>&1 | grep -E "✓|×|Tests") ;;
chrome) chrome; chrome
  echo '=== .env를 읽게 되돌리고 다른 쿠키 이름'; echo BFF_ACCESS_COOKIE=tooday_dev > apps/bff/.env; sed -i "s/'--no-env-file', //" scripts/signed-in-screens.test.ts; chrome ;;
left) google-chrome --version; bun tmp98/leftover.ts ;;
esac
exit 0
