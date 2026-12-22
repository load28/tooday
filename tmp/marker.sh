#!/usr/bin/env bash
set -uo pipefail
git --version
secret="ghp_$(python3 -c "print(''.join('0123456789abcdefghijklmnopqrstuvwxyz'[(i*7)%36] for i in range(36)))")"
work="$(mktemp -d)"
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.com GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.com
c() { git add -A && git commit -qm "$1"; }
make() { mkdir "$work/$1"; cd "$work/$1"; git init -q -b main; echo "$secret" > leak.txt; c leak; seq 1 9 > f.txt; c base
  git checkout -q -b work; sed -i 's/^5$/W/' f.txt; c w; git checkout -q main; sed -i 's/^5$/M/' f.txt; c m; git checkout -q work; git merge -q main >/dev/null 2>&1; seq 1 9 > f.txt; c merge
  for i in $(seq "$3"); do echo "$i" > "n$i.txt"; c "n$i"; done
  printf '%s\n' "$2" > .gitattributes; c attributes; }
look() { sha="$(git rev-parse HEAD)"
  echo "  range only : [$(git log -p -U0 --no-renames "$sha" 2>&1 >/dev/null)] exit $?"
  echo "  --text     : [$(git log -p -U0 --no-renames --text "$sha" 2>&1 >/dev/null)]"
  echo "  both       : [$(git log -p -U0 --no-renames --text --remerge-diff "$sha" 2>&1 >/dev/null)]"
  hit=0; zero=0; for i in $(seq 10); do out="$(gitleaks detect --source . --log-opts="--text --remerge-diff $sha" --redact --no-banner --no-color --verbose 2>&1)"; code=$?; grep -q 'File: *leak.txt' <<<"$out" && hit=$((hit+1)); [ $code = 0 ] && zero=$((zero+1)); done
  echo "  gitleaks 10회: 찾음 $hit, 종료 코드 0 $zero"; grep -aE 'ERR|WRN|commits scanned' <<<"$out" | head -4; }
make none '*.md text' 5; echo "== 대조군"; look
make size '*.txt conflict-marker-size=abc' 5; echo "== conflict-marker-size=abc, 뒤 커밋 5개"; look
make size300 '*.txt conflict-marker-size=abc' 300; echo "== conflict-marker-size=abc, 뒤 커밋 300개"; look
make binary '*.txt merge=binary' 5; echo "== merge=binary"; look
make driver '*.txt merge=nosuch' 5; echo "== merge=nosuch"; look
exit 0
