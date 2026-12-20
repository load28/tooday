set +e
W="$GITHUB_WORKSPACE"
T="$W/deploy/terraform"
P="$T/.tflint.d/policies/helm_release_version.rego"
echo "=== tftest verbose"
( cd "$T" && terraform test -filter=tests/chart_versions.tftest.hcl -verbose ) 2>&1 | sed 's/\x1b\[[0-9;]*m//g' | grep -v "^\s*$" | head -120
echo "=== (a) init debug"
( cd "$T"; export TFLINT_LOG=debug; rm -rf ~/.tflint.d/plugins; tflint --init > "$RUNNER_TEMP/init.log" 2>&1; echo "init exit=$?"; grep -i -E "attest|verif|signature|Installed" "$RUNNER_TEMP/init.log" )
echo "=== (e) modules requiring helm"
grep -rln --include=*.tf -E 'hashicorp/helm|resource "helm_' "$T/.terraform/modules" || echo "none in modules"
grep -ln --include=*.tf -E 'hashicorp/helm|resource "helm_' "$T"/*.tf
edit() { python3 - "$@" <<'PY'
import sys
path, old, new = sys.argv[1], sys.argv[2], sys.argv[3]
s = open(path).read()
assert s.count(old) == 1, (path, old)
open(path, "w").write(s.replace(old, new))
PY
[ $? -eq 0 ] || echo "EDIT FAILED: $2"
}
check() {
  name="$1"
  ( cd "$T" && TFLINT_OPA_TEST=1 tflint --format=compact ) > "$RUNNER_TEMP/opa.log" 2>&1; opa=$?
  ( cd "$W" && bun test ./scripts/ci/helm-release-version-policy.test.ts ) > "$RUNNER_TEMP/bun.log" 2>&1; bt=$?
  ( cd "$T" && terraform test -filter=tests/chart_versions.tftest.hcl ) > "$RUNNER_TEMP/tft.log" 2>&1; tf=$?
  echo "MUTATION $name opa_test=$opa runner_test=$bt tftest=$tf"
  grep -E "test failed|Error -" "$RUNNER_TEMP/opa.log" | head -8
  grep -E "\(fail\)|pass$|fail$" "$RUNNER_TEMP/bun.log" | head -8
  grep -E "run \".*\"\.\.\.|passed|failed" "$RUNNER_TEMP/tft.log" | sed 's/\x1b\[[0-9;]*m//g' | head -10
  ( cd "$W" && git checkout -q -- deploy/terraform scripts/ci/helm-release-version-policy.test.ts )
}
echo "=== timing unchanged"
( cd "$T" && time terraform test -filter=tests/chart_versions.tftest.hcl ) 2>&1 | sed 's/\x1b\[[0-9;]*m//g' | tail -12
check unchanged
edit "$P" '{"expand_mode": "none"}' '{"expand_mode": "expand"}'; check expand-mode
edit "$P" $'\trelease.config.version.unknown\n\tissue' $'\tfalse\n\tissue'; check drop-unknown-rule
edit "$T/addons.tf" '"^(0|' '"(0|'; check drop-caret
edit "$T/addons.tf" ')*))?$"' ')*))?"'; check drop-dollar
edit "$P" $'\tcount(chart_version_pattern_locals) == 0\n' $'\tcount(chart_version_pattern_locals) == 0\n\tfalse\n'; check missing-pattern-passes
edit "$P" $'\tpattern := chart_version_pattern\n' ''; edit "$P" 'regex.match(pattern,' 'regex.match(chart_version_pattern,'; check unbound-pattern
edit "$P" $'\tis_null(release.config.version.value)\n' $'\tfalse\n'; check drop-null-rule
edit "$P" $'\tnot "version" in object.keys(release.config)\n' $'\tfalse\n'; check drop-missing-rule
edit "$P" $'\tregex.is_valid(local.expr.value)\n' ''; check drop-is-valid
edit "$T/variables.tf" 'can(regex(local.chart_version_pattern, var.argocd_chart_version))' 'true'; check drop-validation
edit "$T/variables.tf" 'can(regex(local.chart_version_pattern, var.argocd_chart_version))' 'can(regex("[0-9]+\\.[0-9]+\\.[0-9]+", var.argocd_chart_version))'; check unanchored-validation
edit "$T/variables.tf" 'can(regex(local.chart_version_pattern, var.argocd_chart_version))' 'can(regex("^v?[0-9]+\\.[0-9]+\\.[0-9]+$", var.argocd_chart_version))'; check v-prefix-validation
exit 0
