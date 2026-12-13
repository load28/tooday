#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root"

status=0
found=0
for dockerfile in apps/*/Dockerfile; do
  while IFS=: read -r line_no line; do
    found=$((found + 1))
    read -r -a words <<< "$line"
    image=""
    for word in "${words[@]:1}"; do
      [[ "$word" == --* ]] && continue
      image="$word"
      break
    done
    if [[ "$image" == *'$'* ]]; then
      echo "::error file=${dockerfile},line=${line_no}::베이스 이미지는 리터럴로 적어야 한다 — Dependabot은 변수(ARG)로 쓴 이미지를 보지 못한다: ${line}"
      status=1
    fi
  done < <(grep -inE '^[[:space:]]*FROM[[:space:]]' "$dockerfile" || true)
done

if [[ "$found" -eq 0 ]]; then
  echo "::error::apps/*/Dockerfile에서 FROM 줄을 찾지 못했다 — 검사가 아무것도 보지 않았다"
  exit 1
fi
if [[ "$status" -eq 0 ]]; then
  echo "Dockerfile 베이스 이미지 ${found}곳이 모두 리터럴이다"
fi
exit "$status"
