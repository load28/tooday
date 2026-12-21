set -uo pipefail
cd "$(git rev-parse --show-toplevel)/deploy/terraform"
helm version --short || { echo "NO HELM"; exit 1; }
out="$RUNNER_TEMP/t228"; mkdir -p "$out"
render() { helm template argo-cd argo-cd --repo https://argoproj.github.io/argo-helm --version "$1" --namespace argocd --kube-version 1.36.0 -f "$2" > "$out/$3.yaml" || exit 1; }
printf 'global:\n  image:\n    tag: v3.5.13\n' > "$out/old-values.yaml"
render 10.11.7 "$out/old-values.yaml" old
render 10.20.12 argocd-values.yaml new
for v in old new; do
  echo "== images $v"; grep -hoE '^ +(- )?image: .*' "$out/$v.yaml" | sed 's/^ *\(- \)*//' | sort | uniq -c
  echo "== version labels $v"; grep -hoE 'app.kubernetes.io/version: .*' "$out/$v.yaml" | sort | uniq -c
  python3 - "$out/$v.yaml" > "$out/$v.names" <<'P'
import sys, yaml
for d in yaml.safe_load_all(open(sys.argv[1])):
    if d: print(d['apiVersion'], d['kind'], d['metadata'].get('namespace', '-'), d['metadata']['name'])
P
  sort -o "$out/$v.names" "$out/$v.names"; wc -l "$out/$v.names"
done
echo "== 3.6.6 remaining: $(grep -c 'v3\.6\.6' "$out/new.yaml")"
echo "== kind/name diff"; diff "$out/old.names" "$out/new.names"
echo "== spec diff per object"
python3 - "$out/old.yaml" "$out/new.yaml" <<'P'
import sys, yaml
def load(p): return {(d['kind'], d['metadata']['name']): d for d in yaml.safe_load_all(open(p)) if d}
def walk(a, b, p=''):
    if type(a) != type(b): yield p, a, b
    elif isinstance(a, dict):
        for k in sorted(set(a) | set(b)): yield from (walk(a[k], b[k], p + '/' + str(k)) if k in a and k in b else [(p + '/' + str(k), a.get(k, '<none>'), b.get(k, '<none>'))])
    elif isinstance(a, list):
        named = all(isinstance(x, dict) and 'name' in x for x in a + b)
        if named: yield from walk({x['name']: x for x in a}, {x['name']: x for x in b}, p)
        elif a != b: yield p, a, b
    elif a != b: yield p, a, b
o, n = load(sys.argv[1]), load(sys.argv[2])
for k in sorted(o.keys() & n.keys()):
    if k[0] == 'CustomResourceDefinition': continue
    for p, a, b in walk(o[k], n[k]):
        if 'helm.sh/chart' in p or 'app.kubernetes.io/version' in p: continue
        print(*k, p, '|', str(a)[:90], '->', str(b)[:90])
P
echo "== mutation: set overrides global.image.tag"
cp addons.tf "$out/addons.tf"
python3 - <<'P'
s = open('addons.tf').read()
a = '  values = [file("${path.module}/argocd-values.yaml")]\n'
assert s.count(a) == 1
open('addons.tf', 'w').write(s.replace(a, a + '\n  set = [{ name = "global.image.tag", value = "v3.6.6" }]\n'))
P
terraform test -no-color > "$out/mutation.log" 2>&1; echo "terraform test exit $?"
grep -E 'fail|Error|error_message|passed' "$out/mutation.log" | head -20
cp "$out/addons.tf" addons.tf
terraform test -no-color > "$out/base.log" 2>&1; echo "restored exit $?"; tail -2 "$out/base.log"
