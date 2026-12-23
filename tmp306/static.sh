set -uo pipefail
V=5.8.3; bun scripts/ci/fetch-pinned-file.ts "https://github.com/kubernetes-sigs/kustomize/releases/download/kustomize%2Fv$V/kustomize_v${V}_linux_amd64.tar.gz" cb9e31198d3f63b44848bd0afc4c8efc56e6cfef9c93a4a39a211940e6decd61 /tmp/k.tgz > /dev/null && tar -xzf /tmp/k.tgz -C /tmp kustomize
P=deploy/k8s/overlays/production
bun scripts/ci/fetch-kubernetes-openapi.ts /tmp/openapi.json > /dev/null
check() { echo "--- $1"; /tmp/kustomize build $P > /tmp/p.yaml || { echo "렌더 실패"; return; }
  bun scripts/ci/check-egress-policies.ts /tmp/p.yaml deploy/k8s/operations > /tmp/o; echo "나가는 길 $? $(head -c 260 /tmp/o)"
  bun scripts/ci/check-workload-config-references.ts /tmp/p.yaml /tmp/openapi.json > /tmp/o; echo "설정 참조 $? $(head -c 200 /tmp/o)"
  bun scripts/ci/check-workload-secrets.ts /tmp/p.yaml deploy/k8s/operations > /tmp/o; echo "비밀 $? $(head -c 160 /tmp/o)"
  git checkout -q -- deploy; }
extra() { cat > $P/extra.yaml; sed -i 's/  - data-store-egress.yaml/&\n  - extra.yaml/' $P/kustomization.yaml; }
np() { printf 'apiVersion: %s\nkind: %s\nmetadata:\n  name: extra\nspec:\n  podSelector:\n%s\n  policyTypes: ["Egress"]\n  egress:\n    - {}\n' "$1" "$2" "$3"; }
check 기준
np networking.k8s.io/v1 NetworkPolicy '    matchExpressions: [{key: pod-template-hash, operator: Exists}]' | extra; check 'pod-template-hash가 있는 Pod를 모두 엶'
np networking.k8s.io/v1 NetworkPolicy '    matchLabels: {job-name: bff-migrate}' | extra; check 'job-name=bff-migrate를 모두 엶'
np networking.k8s.io/v1 NetworkPolicy '    matchLabels: {app.kubernetes.io/name: wbe}' | extra; check '없는 이름표를 고름'
np crd.projectcalico.org/v1 NetworkPolicy '    matchLabels: {app.kubernetes.io/name: web}' | extra; check Calico
np networking.k8s.aws/v1alpha1 ClusterNetworkPolicy '    matchLabels: {app.kubernetes.io/name: web}' | extra; check ClusterNetworkPolicy
{ echo 'apiVersion: v1'; echo 'kind: List'; echo 'items:'; np networking.k8s.io/v1 NetworkPolicy '    matchLabels: {app.kubernetes.io/name: web}' | sed 's/^/    /; 1s/^    /  - /'; } | extra; check 'List로 감쌈'
sed -i 's/          envFrom:/          env: [{name: BFF_INTERNAL_URL, value: "http:\/\/bff"}]\n&/' deploy/k8s/base/web.yaml; check '웹 컨테이너의 env가 주소를 덮음'
sed -i 's#http://bff:3002#https://bff:3002#' $P/kustomization.yaml; check '주소가 https'
for n in default-deny-egress dns-egress web-egress; do python3 -c "
p='deploy/k8s/base/network-policy.yaml';d=open(p).read().split('---\n');open(p,'w').write('---\n'.join(x for x in d if 'name: $n\n' not in x))"; check "$n 지움"; done
exit 0
