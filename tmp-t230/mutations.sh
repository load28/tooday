#!/usr/bin/env bash
set -uo pipefail
vars=deploy/terraform/variables.tf
pin=scripts/ci/pinned-kubernetes-openapi.ts
old_sha=a3cbb14c08e7832e80776e717a5658a178dccb3562cc5c1238193634b6985ff8
new_sha=d09ab224a98fb9c0e7fd128b6f395f66b23d43b6635272109dcaaafc4a3dd9c9
failed=0

binding() {
  (cd deploy/terraform && go run github.com/hashicorp/terraform-config-inspect@v0.0.0-20260904064934-75d64de68c31 --json .) > "$RUNNER_TEMP/inspect.json" || return 99
  bun scripts/ci/check-kubernetes-version-binding.ts "$RUNNER_TEMP/inspect.json"
}
fetch() { bun scripts/ci/fetch-kubernetes-openapi.ts "$RUNNER_TEMP/openapi.json"; }

expect() {
  local name="$1" want="$2" pattern="$3"; shift 3
  local out code
  out="$("$@" 2>&1)"; code=$?
  if [ "$code" = "$want" ] && grep -qF -- "$pattern" <<< "$out"; then echo "OK  $name"; else echo "BAD $name (code $code)"; failed=1; fi
  sed 's/^::error::/    [error] /; s/^/    /' <<< "$out"
}
reset() { git checkout -q -- "$vars" "$pin"; }
must_change() { git diff --quiet -- "$1" && { echo "BAD mutation did not change $1"; failed=1; }; return 0; }

expect 'baseline binding' 0 '"1.37"' binding
expect 'baseline fetch' 0 "$new_sha" fetch

sed -i -e "s/'1.37'/'1.36'/" -e 's/v1.37.4/v1.36.8/' -e "s/$new_sha/$old_sha/" "$pin"; must_change "$pin"
expect 'only variables.tf raised' 1 '"1.36"이어야 한다(지금: "1.37")' binding
reset

sed -i 's/"1.37"/"1.36"/' "$vars"; must_change "$vars"
expect 'only pinned file raised' 1 '"1.37"이어야 한다(지금: "1.36")' binding
reset

sed -i 's/v1.37.4/v1.36.8/' "$pin"; must_change "$pin"
expect 'version raised, tag stays v1.36.8' 1 'v1.37.<패치 번호> 꼴이어야 한다(지금: "v1.36.8")' fetch
reset

sed -i "s/$new_sha/$old_sha/" "$pin"; must_change "$pin"
expect 'tag raised, sha256 stays' 1 "$new_sha" fetch
reset

exit "$failed"
