set -uo pipefail
bun install --frozen-lockfile > /tmp/i.log 2>&1; echo "install $?"
bunx biome check --write scripts > /tmp/b.log 2>&1; echo "=== biome $?"; tail -20 /tmp/b.log
echo DIFFSTART; git diff -- scripts | gzip -9 | base64 -w0; echo; echo DIFFEND
bun run typecheck > /tmp/tc.log 2>&1; echo "=== typecheck $?"; grep error /tmp/tc.log | head -20
bun run lint:deps > /tmp/ld.log 2>&1; echo "=== lint:deps $?"
rm .github/workflows/tmp291.yml
bun test ./scripts > /tmp/t.log 2>&1; echo "=== scripts tests $?"; grep -E '^\(fail\)| pass$| fail$' /tmp/t.log
V=5.8.3; bun scripts/ci/fetch-pinned-file.ts "https://github.com/kubernetes-sigs/kustomize/releases/download/kustomize%2Fv$V/kustomize_v${V}_linux_amd64.tar.gz" cb9e31198d3f63b44848bd0afc4c8efc56e6cfef9c93a4a39a211940e6decd61 /tmp/k.tgz > /dev/null && tar -xzf /tmp/k.tgz -C /tmp kustomize
P=deploy/k8s/overlays/production; E=$P/data-store-egress.yaml; N=deploy/k8s/base/network-policy.yaml
check() { /tmp/kustomize build $P > /tmp/p.yaml || { echo "렌더 실패"; return; }; bun scripts/ci/check-egress-policies.ts /tmp/p.yaml deploy/k8s/operations | cut -c1-260; echo "exit ${PIPESTATUS[0]}"; }
echo "--- 렌더한 production"; check
bun scripts/ci/fetch-kubernetes-openapi.ts /tmp/openapi.json > /dev/null
others() { for f in check-workload-secrets check-argocd-sync-order check-alb-request-validation check-bff-shutdown-budget check-argocd-resource-annotations check-app-connection-limit check-workload-config-references; do a=""; [ $f = check-workload-secrets ] && a=deploy/k8s/operations; [ $f = check-workload-config-references ] && a=/tmp/openapi.json; bun scripts/ci/$f.ts /tmp/p.yaml $a > /dev/null; echo "$f $?"; done; }
others
mut() { echo "--- 변이: $1"; shift; "$@"; git diff --quiet -- deploy && echo "바뀐 것 없음"; check; git checkout -q -- deploy; }
mut 'data-store-egress를 뺌' sed -i '/data-store-egress/d' $P/kustomization.yaml
mut 'Job 규칙에서 bff-migrate를 뺌' sed -i 's/\[bff-migrate, bff-owner-command\]/[bff-owner-command]/' $E
mut 'Job 규칙에서 bff-owner-command를 뺌' sed -i 's/\[bff-migrate, bff-owner-command\]/[bff-migrate]/' $E
mut 'DB 규칙을 모든 Pod에' python3 -c "p='$E';s=open(p).read();a='''  podSelector:
    matchLabels:
      app.kubernetes.io/name: bff
''';assert a in s;open(p,'w').write(s.replace(a,'  podSelector: {}\n'))"
mut 'Service만 80으로' sed -i 's/port: 3002$/port: 80/' deploy/k8s/base/bff.yaml
mut '주소만 http://bff로' sed -i 's#http://bff:3002#http://bff#' $P/kustomization.yaml
mut 'Service와 주소를 함께 80으로' sed -i 's/port: 3002$/port: 80/;s#http://bff:3002#http://bff#' deploy/k8s/base/bff.yaml $P/kustomization.yaml
mut 'DB 대역만 0.0.0.0/0' sed -i '0,/<VPC_CIDR>/s//0.0.0.0\/0/' $E
mut '기본 막기와 DNS를 지움' python3 -c "p='$N';s=open(p).read();d=s.split('---\n');open(p,'w').write('---\n'.join(x for x in d if 'name: default-deny-egress' not in x and 'name: dns-egress' not in x))"
mut '웹 규칙을 지움' python3 -c "p='$N';s=open(p).read();d=s.split('---\n');open(p,'w').write('---\n'.join(x for x in d if 'name: web-egress' not in x))"
mut 'policyTypes 없이 웹을 엶' bash -c "printf -- '---\napiVersion: networking.k8s.io/v1\nkind: NetworkPolicy\nmetadata:\n  name: extra\nspec:\n  podSelector:\n    matchLabels:\n      app.kubernetes.io/name: web\n  egress:\n    - {}\n' >> $N"
mut '웹이 hostNetwork' sed -i '0,/terminationGracePeriodSeconds: 30/s//hostNetwork: true\n      terminationGracePeriodSeconds: 30/' deploy/k8s/base/web.yaml
extra() { printf -- '---\napiVersion: networking.k8s.io/v1\nkind: NetworkPolicy\nmetadata:\n  name: extra\nspec:\n  podSelector: %s\n  policyTypes: ["Egress"]\n  egress:\n    - {}\n' "$1" >> $N; }
mut 'pod-template-hash Exists' extra '{matchExpressions: [{key: pod-template-hash, operator: Exists}]}'
mut 'pod-template-hash In' extra '{matchExpressions: [{key: pod-template-hash, operator: In, values: [abc]}]}'
mut 'job-name' extra '{matchLabels: {job-name: bff-migrate}}'
mut 'batch job-name' extra '{matchLabels: {batch.kubernetes.io/job-name: bff-migrate}}'
mut '이름표 오타' extra '{matchLabels: {app.kubernetes.io/name: wbe}}'
mut 'env가 주소를 덮음' sed -i 's#          envFrom:#          env:\n            - name: BFF_INTERNAL_URL\n              value: http://bff\n          envFrom:#' deploy/k8s/base/web.yaml
mut 'https 주소' sed -i 's#http://bff:3002#https://bff:3002#' $P/kustomization.yaml
mut 'main의 매니페스트' bash -c "git rm -rq --cached deploy; rm -rf deploy; git checkout -q origin/main -- deploy; git reset -q"
exit 0
