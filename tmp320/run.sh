#!/usr/bin/env bash
set -uo pipefail
T=scripts/signed-in-screens.test.ts
one() {
  local n=$1 patches=$2; shift 2
  for i in $(seq "$n"); do
    git checkout -q HEAD -- apps scripts; python3 tmp320/patch.py $patches || exit 1
    exec 3<>/dev/tcp/localhost/6379; printf 'FLUSHALL\r\n' >&3; head -c 5 <&3 >/dev/null; exec 3>&-
    bun test ./$T "$@" > /tmp/o 2>&1; code=$?
    echo "## $patches #$i exit $code $(grep -E '^ *[0-9]+ (pass|fail)' /tmp/o | tr -d '\n')"
    grep -aE '^(TL|STORM|HELD|FRONT) ' /tmp/o | cut -c1-2600
    grep -a '^(fail)' /tmp/o | sort -u | sed 's/화면을 새로 열면 > //' | cut -c1-260
    grep -aE '^(error|Error|TypeError)' /tmp/o | cut -c1-300 | sort | uniq -c
  done
}
A='다른 탭이 계정'
google-chrome --version
case $1 in
hold) one 1 "net1,0" -t 로그아웃; one 3 holdbefore -t 로그아웃; one 3 holdafter -t 로그아웃; one 2 settled -t 로그아웃 ;;
storm) one 3 "timeline net1,0" -t "$A"; one 5 "storm timeline net1,0" -t "$A"; one 3 "storm timeline net8,0" -t "$A"; one 3 "storm timeline net1,200" -t "$A"; one 2 "storm timeline net20,0" -t "$A" ;;
mut) one 1 "timeline net1,0"; one 1 writesaccepted -t "$A"; one 1 readsaccepted -t "$A"; one 1 noclick -t "$A"; one 1 bffaccept -t "$A"; one 1 usercheck -t '액세스 만료: true' ;;
esac
exit 0
