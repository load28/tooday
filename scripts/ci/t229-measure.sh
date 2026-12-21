set -euo pipefail
W="$RUNNER_TEMP/t229"; mkdir -p "$W"; TF="$PWD"
echo "== registry"
curl -sSIL --max-time 20 -H 'Accept: application/vnd.oci.image.index.v1+json' -H 'Accept: application/vnd.docker.distribution.manifest.list.v2+json' \
  https://registry.k8s.io/v2/metrics-server/metrics-server/manifests/v0.9.2 | grep -iE '^HTTP|docker-content-digest' || echo "registry check failed"
echo "== helm"
helm version --short
REPO=https://kubernetes-sigs.github.io/metrics-server/
printf 'image:\n  tag: v0.9.2\n' > "$W/values.yaml"
render() { helm template metrics-server metrics-server --repo "$REPO" --version "$1" -n kube-system --kube-version 1.36.0 "${@:3}" > "$W/$2.yaml"; }
render 3.13.1 old & a=$!
render 3.14.0 new -f "$W/values.yaml" & b=$!
render 3.14.0 default & c=$!
wait $a; wait $b; wait $c
for f in old new default; do echo "$f images:"; grep -E '^ *image:' "$W/$f.yaml"; done
echo "== kinds/names old vs new"
names() { python3 -I -c '
import sys,yaml
for d in yaml.safe_load_all(open(sys.argv[1])):
    if d: print(d["kind"], d["metadata"].get("namespace","-"), d["metadata"]["name"])' "$1" | sort; }
names "$W/old.yaml" | tee "$W/old.names"; names "$W/new.yaml" > "$W/new.names"
diff "$W/old.names" "$W/new.names" && echo "NAMES SAME"
echo "== args old vs new"
args() { python3 -I -c '
import sys,yaml
for d in yaml.safe_load_all(open(sys.argv[1])):
    if d and d["kind"]=="Deployment": print("\n".join(d["spec"]["template"]["spec"]["containers"][0]["args"]))' "$1"; }
args "$W/old.yaml" | tee "$W/old.args"; args "$W/new.yaml" > "$W/new.args"
diff "$W/old.args" "$W/new.args" && echo "ARGS SAME"
echo "== full diff old new"; diff -u0 "$W/old.yaml" "$W/new.yaml" || true
echo "== mutations"
mutate() { python3 -I - "$1" "$2" <<'PY'
import sys
kind, path = sys.argv[1:]
s = open(path).read()
tag = '      tag = "v0.9.2"\n'
block = '  values = [yamlencode({\n    image = {\n' + tag + '    }\n  })]\n'
assert s.count(block) == 1
r = {
  "none": block,
  "tag_no_v": block.replace("v0.9.2", "0.9.2"),
  "tag_minor": block.replace("v0.9.2", "v0.9"),
  "tag_latest": block.replace("v0.9.2", "latest"),
  "tag_prerelease": block.replace("v0.9.2", "v0.9.2-rc.1"),
  "no_values": "",
  "extra_top_key": block.replace("    }\n", "    }\n    replicas = 2\n"),
  "extra_image_key": block.replace(tag, tag + '      repository = "example.com/x"\n'),
  "second_values": block.replace("  })]", '  }), yamlencode({ image = { tag = "v0.9.0" } })]'),
  "set": block + '  set = [{ name = "image.tag", value = "v0.9.0" }]\n',
  "set_list": block + '  set_list = [{ name = "args", value = ["--v=4"] }]\n',
  "set_sensitive": block + '  set_sensitive = [{ name = "image.tag", value = "v0.9.0" }]\n',
}[kind]
open(path, "w").write(s.replace(block, r))
PY
}
one() {
  local d="$TF/../t229-$1"; cp -r "$TF" "$d"; mutate "$1" "$d/addons.tf"; cd "$d"
  local code=0; terraform test -no-color -filter=tests/chart_versions.tftest.hcl > "$W/$1.out" 2>&1 || code=$?
  { echo "MUTATION $1 exit=$code"; grep -E 'run "(metrics_server|argocd_values)|metrics-server 릴리스|^Error|Invalid|^(Success|Failure)!' "$W/$1.out" || true; } > "$W/$1.res"
}
export -f one mutate; export TF W
time printf '%s\n' none tag_no_v tag_minor tag_latest tag_prerelease no_values extra_top_key extra_image_key second_values set set_list set_sensitive | xargs -P 4 -I{} bash -euo pipefail -c 'one {}'
cat "$W"/*.res
