#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root"

pinned='^[^$@[:space:]]+:[A-Za-z0-9_][A-Za-z0-9_.-]*@sha256:[0-9a-f]{64}$'
status=0
found=0
for dockerfile in apps/*/Dockerfile; do
  unpulled=" scratch "
  while IFS=: read -r line_no line; do
    found=$((found + 1))
    read -r -a words <<< "$line"
    image=""
    stage=""
    for ((i = 1; i < ${#words[@]}; i++)); do
      word="${words[i]}"
      if [[ -z "$image" ]]; then
        [[ "$word" == --* ]] && continue
        image="$word"
      elif [[ "${word,,}" == "as" ]]; then
        stage="${words[i + 1]:-}"
        break
      fi
    done
    if [[ "$unpulled" != *" ${image,,} "* && ! "$image" =~ $pinned ]]; then
      echo "::error file=${dockerfile},line=${line_no}::베이스 이미지는 리터럴 '이미지:태그@sha256:다이제스트'로 적어야 한다 — 변수(ARG)는 Dependabot이 보지 못하고, 다이제스트가 없으면 같은 태그에 다른 내용이 올라와도 모른다: ${line}"
      status=1
    fi
    [[ -n "$stage" ]] && unpulled+="${stage,,} "
  done < <(grep -inE '^[[:space:]]*FROM[[:space:]]' "$dockerfile" || true)
done

if [[ "$found" -eq 0 ]]; then
  echo "::error::apps/*/Dockerfile에서 FROM 줄을 찾지 못했다 — 검사가 아무것도 보지 않았다"
  exit 1
fi
if [[ "$status" -eq 0 ]]; then
  echo "Dockerfile 베이스 이미지 ${found}곳이 모두 태그와 다이제스트로 고정돼 있다"
fi
exit "$status"
