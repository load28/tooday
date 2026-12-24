set -u
git apply --index tmp114/T359.diff || exit 1
bun run typecheck 2>&1 | grep -E "error|Tasks:"; bunx --no-install biome check --diagnostic-level=error scripts 2>&1 | tail -60
kustomize version; O=deploy/k8s/overlays/production/kustomization.yaml
kustomize build deploy/k8s/overlays/production > /tmp/p.yaml || exit 1
grep -n "target-group-attributes\|healthcheck-path" /tmp/p.yaml
kustomize build deploy/k8s/overlays/production > /tmp/new.yaml; git stash -q; kustomize build deploy/k8s/overlays/production > /tmp/old.yaml; git stash pop -q --index; echo "## 렌더 차이"; diff /tmp/old.yaml /tmp/new.yaml
echo "## main의 렌더"; bun scripts/ci/check-web-stickiness.ts /tmp/old.yaml; echo "exit $?"
echo "## 시안의 렌더"; bun scripts/ci/check-web-stickiness.ts /tmp/p.yaml; echo "exit $?"
bun test ./scripts/ci/check-web-stickiness.test.ts ./scripts/ci/pr-check-steps.test.ts ./scripts/ci/check-pr-workflow-keys.test.ts 2>&1 | grep -aE '^\(fail\)|error:|^ *[0-9]+ (pass|fail)'
bun scripts/ci/check-pr-workflow-keys.ts .github/workflows/test.yml 2>&1 | tail -3
for c in $(ls scripts/ci/check-alb*.ts scripts/ci/check-*alb*.ts 2>/dev/null | grep -v test | sort -u); do echo "-- $c"; bun $c /tmp/p.yaml 2>&1 | tail -2; done
S=scripts/ci/check-web-stickiness.ts; cp $S /tmp/S; cp $O /tmp/O
m() { python3 - "$2" "$3" "$4" <<'P'
import sys
p,a,b=sys.argv[1:]; s=open(p).read(); assert s.count(a)>=1,a; open(p,'w').write(s.replace(a,b,1))
P
 kustomize build deploy/k8s/overlays/production > /tmp/m.yaml; r1=$(bun $S /tmp/m.yaml >/dev/null 2>&1; echo $?); r2=$(bun test ./scripts/ci/check-web-stickiness.test.ts >/dev/null 2>&1; echo $?); echo "[mut] $1 | render $r1 | test $r2"; cp /tmp/S $S; cp /tmp/O $O; }
m '바꾸지 않음' $O 'stickiness.enabled=true' 'stickiness.enabled=true'
m '설정: 꺼짐' $O 'stickiness.enabled=true' 'stickiness.enabled=false'
m '설정: 해제 지연 빠짐' $O 'target-group-attributes: deregistration_delay.timeout_seconds=30,stickiness' 'target-group-attributes: stickiness'
m '설정: 앱 쿠키' $O 'type=lb_cookie' 'type=app_cookie'
m '설정: 시간 빠짐' $O ',stickiness.lb_cookie.duration_seconds=60' ''
m '검사: enabled를 안 봄' $S "  ['stickiness.enabled', 'true'],
" ''
m '검사: type을 안 봄' $S "  ['stickiness.type', 'lb_cookie'],
" ''
m '검사: 시간을 안 봄' $S "/^[1-9]\\d*\$/.test(values.get(duration) ?? '')" 'true'
m '검사: 시간 0을 받음' $S '/^[1-9]\d*$/' '/^\d+$/'
m '검사: 해제 지연을 안 봄' $S 'drainDelays.size === 1 && drainDelays.has(values.get(drainDelay))' 'true'
m '검사: 해제 지연이 있기만 하면 됨' $S 'drainDelays.size === 1 && drainDelays.has(values.get(drainDelay))' 'values.has(drainDelay)'
m '검사: target-type을 안 봄' $S "annotationsOf(ingress)[targetType] !== 'ip'" 'false && ingress'
m '검사: 이름을 안 봄' $S " && metadataOf(item).name === 'web'" ''
m '검사: 둘째 web을 못 봄' $S 'web === undefined || webs.length > 1' 'web === undefined'
m '검사: 중복 키를 안 봄' $S 'entries.length === values.size' 'true'
m '검사: 쉼표를 안 봄' $S 'trailingComma ?' 'false && trailingComma ?'
m '검사: 문제가 있어도 0' $S '    process.exit(1);
  }' '    process.exit(0);
  }'
