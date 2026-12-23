#!/usr/bin/env bash
set -uo pipefail
PART="$1"
new="$PWD"; old=/tmp/old
each() {
  local tree="$1" out="$2" f
  mkdir -p "$out"
  for f in $(cd "$tree/apps/bff" && find src -name '*.test.ts' | sort | awk -v p="$PART" 'NR % 4 == p'); do
    : > "$out/raw"
    (cd "$tree/apps/bff" && PROBE_OUT="$out/raw" bun test "./$f" > "$out/log" 2>&1) || { echo "실패 $tree $f"; grep -a '(fail)' "$out/log" | head -3; }
    sort "$out/raw" | uniq -c > "$out/$(echo "$f" | tr / _).txt"
  done
  rm -f "$out/raw" "$out/log"
}
each "$old" /tmp/ov; each "$new" /tmp/nv
echo "main 파일 $(ls /tmp/ov | wc -l), 새 코드 파일 $(ls /tmp/nv | wc -l), 값이 찍힌 파일 $(find /tmp/nv -size +0 | wc -l)"
diff -ru /tmp/ov /tmp/nv && echo "모두 같음"
echo "== 새 코드에 찍힌 값 합"; cat /tmp/nv/* | awk '{n=$1; $1=""; c[$0]+=n} END{for(k in c) print c[k], k}' | sort -k2 | cut -c1-160
exit 0
