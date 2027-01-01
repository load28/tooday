set -uo pipefail
name="$1"; out="$2"; only_build="${3:-}"
s="$out/summary-$name.txt"
echo "## $name $(git rev-parse --short HEAD)" >"$s"
bun install --frozen-lockfile >/dev/null 2>&1 || echo "install failed" >>"$s"
echo "old names in apps/packages: $(git grep -n 'TaskRangeResponse\|taskRangeResponseSchema' -- apps packages | wc -l)" >>"$s"
echo "new names in apps/packages: $(git grep -n 'TaskSnapshotResponse\|taskSnapshotResponseSchema' -- apps packages | wc -l)" >>"$s"
if [[ -z "$only_build" ]]; then
bun run typecheck >"$out/typecheck-$name.log" 2>&1; echo "typecheck exit $?" >>"$s"
./node_modules/.bin/biome check . >"$out/biome-$name.log" 2>&1; echo "biome exit $?" >>"$s"
tail -3 "$out/biome-$name.log" >>"$s"
bun run lint:deps >"$out/deps-$name.log" 2>&1; echo "lint:deps exit $?" >>"$s"
scripts/ci/bff-test-no-skip.sh >"$out/bff-$name.log" 2>&1; echo "bff tests exit $?" >>"$s"
grep -E '^bff: ' "$out/bff-$name.log" >>"$s"
(cd packages/shared && bun test src) >"$out/shared-$name.log" 2>&1; echo "shared tests exit $?" >>"$s"
grep -E '^[[:space:]]*[0-9]+ (pass|fail|skip|todo)$|^Ran ' "$out/shared-$name.log" >>"$s"
for p in apps/web apps/design-guide; do
  (cd "$p" && bun run test) >"$out/$(basename $p)-test-$name.log" 2>&1; echo "$p tests exit $?" >>"$s"
  grep -E 'Test Files|Tests ' "$out/$(basename $p)-test-$name.log" | sed 's/\x1b\[[0-9;]*m//g' >>"$s"
done
fi
(cd apps/web && NITRO_PRESET=node-server bun run build) >"$out/build-$name.log" 2>&1; echo "web build exit $?" >>"$s"
(cd apps/web/.output && find . -type f | sort | xargs sha256sum) >"$out/output-$name.txt"
echo "output files: $(wc -l <"$out/output-$name.txt")" >>"$s"
echo "output js files under public: $(grep -cE '^[0-9a-f]+  \./public/.*\.js$' "$out/output-$name.txt")" >>"$s"
cp apps/web/.output/server/index.mjs "$out/index-$name.mjs"
cp apps/web/.output/nitro.json "$out/nitro-$name.json"
