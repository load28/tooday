#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root"

package_manager="$(jq -r '.packageManager // ""' package.json)"
if [[ ! "$package_manager" =~ ^bun@([0-9]+\.[0-9]+\.[0-9]+)$ ]]; then
  echo "::error file=package.json::packageManager는 bun@X.Y.Z여야 한다 — CI(setup-bun)와 Dockerfile이 이 값을 기준으로 맞춘다 (지금: '${package_manager}')"
  exit 1
fi
version="${BASH_REMATCH[1]}"
shopt -s nocasematch

status=0
found=0
for dockerfile in apps/*/Dockerfile; do
  while IFS=: read -r line_no line; do
    found=$((found + 1))
    tag=""
    if [[ "$line" =~ ^[[:space:]]*FROM[[:space:]]+oven/bun:([^@[:space:]]+) ]]; then
      tag="${BASH_REMATCH[1]}"
    fi
    if [[ "$tag" != "$version" && "$tag" != "$version"-* ]]; then
      echo "::error file=${dockerfile},line=${line_no}::oven/bun 태그는 리터럴 ${version}(또는 ${version}-변형)이어야 한다 — package.json packageManager와 같아야 하고, Dependabot은 리터럴 태그만 올린다: ${line}"
      status=1
    fi
  done < <(grep -inE '^[[:space:]]*FROM[[:space:]].*oven/bun' "$dockerfile" || true)
done

if [[ "$found" -eq 0 ]]; then
  echo "::error::apps/*/Dockerfile에서 oven/bun 베이스 이미지를 찾지 못했다 — 검사가 아무것도 보지 않았다"
  exit 1
fi
if [[ "$status" -eq 0 ]]; then
  echo "Bun ${version}: package.json packageManager와 Dockerfile의 oven/bun ${found}곳이 같다"
fi
exit "$status"
