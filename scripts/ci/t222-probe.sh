set +e
cd "$GITHUB_WORKSPACE/deploy/terraform"
echo "=== DEBUG mock snippets in real runner"
debug_dir() {
  rm -rf "$RUNNER_TEMP/dbg"; mkdir -p "$RUNNER_TEMP/dbg/.tflint.d/policies"
  cp "$GITHUB_WORKSPACE/deploy/terraform/.tflint.d/policies/helm_release_version.rego" "$RUNNER_TEMP/dbg/.tflint.d/policies/"
  printf 'plugin "opa" {\n  enabled = true\n  version = "0.12.0"\n  source  = "github.com/terraform-linters/tflint-ruleset-opa"\n}\n' > "$RUNNER_TEMP/dbg/.tflint.hcl"
  cat > "$RUNNER_TEMP/dbg/.tflint.d/policies/dbg.rego" <<'REGO'
package tflint

import rego.v1

deny_debug contains issue if {
	r := terraform.resources("helm_release", {"version": "string", "count": "any", "for_each": "any"}, {"expand_mode": "none"})
	issue := tflint.issue(json.marshal(r), terraform.module_range())
}
REGO
  printf 'locals {\n  chart_version_pattern = "^x$"\n}\n' > "$RUNNER_TEMP/dbg/locals.tf"
  cat > "$RUNNER_TEMP/dbg/main.tf"
  mkdir -p "$RUNNER_TEMP/dbg/charts"; printf 'output "version" {\n  value = "1.2.3"\n}\n' > "$RUNNER_TEMP/dbg/charts/main.tf"
  ( cd "$RUNNER_TEMP/dbg" && tflint --format=compact 2>&1 | head -30 )
}
debug_dir <<'HCL'
variable "chart_version" {}

module "charts" {
  source = "./charts"
}

resource "helm_release" "from_variable_without_default" {
  version = var.chart_version
}

resource "helm_release" "from_module_output" {
  version = module.charts.version
}
HCL
debug_dir <<'HCL'
variable "release_count" {}

variable "releases" {}

resource "helm_release" "never_created" {
  count = 0
}

resource "helm_release" "unknown_count" {
  count = var.release_count
}

resource "helm_release" "per_item" {
  for_each = var.releases
  version  = each.value
}
HCL
echo "=== (a) init debug"
( export TFLINT_LOG=debug; rm -rf ~/.tflint.d/plugins; tflint --init 2>&1 | grep -i -E "attest|signature|verif|install" | head -20 )
terraform init -backend=false -lockfile=readonly -input=false > /dev/null
echo "=== (e) terraform providers"
terraform providers
echo "=== (d) index.yaml"
for spec in "https://aws.github.io/eks-charts aws-load-balancer-controller 3.8.0" "https://charts.external-secrets.io external-secrets 3.0.0" "https://kubernetes-sigs.github.io/metrics-server metrics-server 3.13.1" "https://argoproj.github.io/argo-helm argo-cd 9.1.5"; do
  set -- $spec
  curl -sSfL "$1/index.yaml" -o "$RUNNER_TEMP/idx.yaml"
  echo "--- $2 generated $(yq '.generated' "$RUNNER_TEMP/idx.yaml")"
  yq -r ".entries[\"$2\"][:4][] | [.version, .appVersion, (.kubeVersion // \"-\"), .created, .digest] | join(\" \")" "$RUNNER_TEMP/idx.yaml"
  echo "chosen:"; yq -r ".entries[\"$2\"][] | select(.version == \"$3\") | [.version, .appVersion, (.kubeVersion // \"-\"), .created, .digest, .urls[0]] | join(\" \")" "$RUNNER_TEMP/idx.yaml"
done
run_mutation() {
  name="$1"; shift
  rm -rf "$RUNNER_TEMP/mut"; cp -r "$GITHUB_WORKSPACE/deploy/terraform" "$RUNNER_TEMP/mut"
  ( cd "$RUNNER_TEMP/mut" && python3 -c "$1" ) || { echo "MUTATION $name: edit failed"; return; }
  shift
  ( cd "$RUNNER_TEMP/mut" && eval "$@" ) > "$RUNNER_TEMP/mut.log" 2>&1
  code=$?
  echo "MUTATION $name exit=$code"; tail -15 "$RUNNER_TEMP/mut.log"
}
sub='import re,sys
def sub(p,a,b,n=1):
    s=open(p).read()
    assert s.count(a)>=1,(p,a)
    open(p,"w").write(s.replace(a,b,n))
'
P=.tflint.d/policies/helm_release_version.rego
echo "=== (b) argocd default 9.1 -> Lint"
run_mutation argocd-default-9.1 "$sub
sub('variables.tf','default     = \"9.1.5\"','default     = \"9.1\"')" "tflint --format=compact"
echo "=== (c) count=0 release without version -> Lint"
run_mutation count0-no-version "$sub
open('addons.tf','a').write('\nresource \"helm_release\" \"probe\" {\n  count     = 0\n  name      = \"probe\"\n  chart     = \"probe\"\n}\n')" "tflint --format=compact"
echo "=== (c2) unchanged lint"
run_mutation none "$sub" "tflint --format=compact"
echo "=== (f) policy test mutations"
run_mutation unchanged-tests "$sub" "TFLINT_OPA_TEST=1 tflint --format=compact"
run_mutation expand-mode "$sub
sub('$P','{\"expand_mode\": \"none\"}','{\"expand_mode\": \"expand\"}')" "TFLINT_OPA_TEST=1 tflint --format=compact"
run_mutation drop-unknown-rule "$sub
sub('$P','\trelease.config.version.unknown\n\tissue','\tfalse\n\tissue')" "TFLINT_OPA_TEST=1 tflint --format=compact"
run_mutation drop-caret "$sub
sub('addons.tf','\"^(0|','\"(0|')" "TFLINT_OPA_TEST=1 tflint --format=compact"
run_mutation drop-dollar "$sub
sub('addons.tf',')*))?\$\"',')*))?\"')" "TFLINT_OPA_TEST=1 tflint --format=compact"
run_mutation missing-pattern-passes "$sub
sub('$P','\tcount(chart_version_pattern_locals) == 0\n','\tcount(chart_version_pattern_locals) == 0\n\tfalse\n')" "TFLINT_OPA_TEST=1 tflint --format=compact"
run_mutation unbound-pattern "$sub
sub('$P','\tpattern := chart_version_pattern\n','')
sub('$P','regex.match(pattern,','regex.match(chart_version_pattern,')" "TFLINT_OPA_TEST=1 tflint --format=compact"
run_mutation drop-null-rule "$sub
sub('$P','\tis_null(release.config.version.value)\n','\tfalse\n')" "TFLINT_OPA_TEST=1 tflint --format=compact"
run_mutation drop-missing-rule "$sub
sub('$P','\tnot \"version\" in object.keys(release.config)\n','\tfalse\n')" "TFLINT_OPA_TEST=1 tflint --format=compact"
run_mutation drop-is-valid "$sub
sub('$P','\tregex.is_valid(local.expr.value)\n','')" "TFLINT_OPA_TEST=1 tflint --format=compact"
echo "=== (g) tftest mutations"
run_mutation drop-validation "$sub
s=open('variables.tf').read(); import re
s=re.sub(r'\n  validation \{\n    condition     = can\(regex\(local.chart_version_pattern.*?\n  \}\n','\n',s,flags=re.S); open('variables.tf','w').write(s)
assert 'chart_version_pattern' not in s" "terraform test -filter=tests/chart_versions.tftest.hcl"
run_mutation unanchored-validation "$sub
sub('variables.tf','can(regex(local.chart_version_pattern, var.argocd_chart_version))','can(regex(\"[0-9]+\\\\\\\\.[0-9]+\\\\\\\\.[0-9]+\", var.argocd_chart_version))')" "terraform test -filter=tests/chart_versions.tftest.hcl"
run_mutation no-dollar-validation "$sub
sub('addons.tf',')*))?\$\"',')*))?\"')" "terraform test -filter=tests/chart_versions.tftest.hcl"
echo "=== timing"
time terraform test -filter=tests/chart_versions.tftest.hcl
exit 0
