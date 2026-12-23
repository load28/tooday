#!/usr/bin/env bash
set -uo pipefail
T=scripts/signed-in-screens.test.ts
use() { git checkout -q HEAD -- apps scripts; cp tmp304/$1/chrome.ts.txt scripts/chrome.ts; cp tmp304/$1/test.ts.txt $T; }
one() {
  exec 3<>/dev/tcp/localhost/6379; printf 'FLUSHALL\r\n' >&3; head -c 5 <&3 >/dev/null; exec 3>&-
  s=$SECONDS; bun test ./$T "${@:2}" > /tmp/o 2>&1; code=$?
  echo "## $1 exit $code $((SECONDS-s))s $(grep -E '^ *[0-9]+ (pass|fail)' /tmp/o | tr -d '\n')"
  grep '^(fail)' /tmp/o | sort -u | cut -c1-230
  grep -E '^(error|Error):' /tmp/o | cut -c1-240 | sort | uniq -c
}
# 코드 변이 CPU 지연 횟수
many() { for i in $(seq $5); do use $1; python3 tmp304/mutate.py $2; python3 tmp304/slow.py $3 $4; one "$1 $2 cpu$3 latency$4 #$i" "${@:6}"; done; }
case $1 in
old) many old none 1 0 3; many old none 8 0 3; many old none 1 200 3; many old delay 1 0 3 ;;
new) many new none 1 0 5; many new none 8 0 5; many new none 1 200 5; many new delay 1 0 5 ;;
rest) for m in ssr norefresh bffaccept noreopen tologin; do many new $m 1 0 1; done
  many new late 1 0 3 -t 로그아웃; many new none 1 1000 3 -t 로그아웃; many new none 20 0 3 -t 로그아웃; many new none 1 1000 2 -t '다른 탭이' ;;
esac
exit 0
