#!/usr/bin/env bash
R=$PWD; export PATH=$R/node_modules/.bin:$R/apps/bff/node_modules/.bin:$PATH
S=packages/shared/src/sync.ts; T=apps/bff/src/modules/task/adapters/tasks-in-scope.ts; Q=apps/bff/src/modules/task/adapters/sql/sync-reader.test.ts
add="s/  v.object({ kind: v.literal('projects') }),/&\n  v.object({ kind: v.literal('unfinished') }),/"
tc() { (cd $1/apps/bff && tsc --noEmit 2>&1 | grep 'error TS' | cut -c1-170 || true); echo "M|   (끝)"; }
back() { git -C $1 checkout -q -- apps packages; }
echo "M| 0 바꾸지 않은 PR"; tc $R
sed -i "$add" /tmp/main/$S; echo "M| 1 main에 종류만 더함"; tc /tmp/main; back /tmp/main
sed -i "$add" $S; echo "M| 2 PR에 종류만 더함"; tc $R
sed -i "s/^    case 'projects':/    case 'unfinished':\n&/" $T; echo "M| 3 +tasksInScope에 적음(남는 오류)"; tc $R
sed -i "s/^    projects: (reader) => reader.snapshot.*/&\n    unfinished: (reader) => reader.snapshot({ userId: USER, scope: { kind: 'unfinished' } }),/" $Q; echo "M| 4 +SQL 테스트 표에 적음(남는 오류; 메모리 표는 그대로)"; tc $R
git checkout -q -- $T; sed -i "s/^    case 'projects':\$/    default:/" $T; echo "M| 5 case projects를 default로 바꾸고 종류를 빠뜨림"; sed -n 6,20p $T; tc $R
back $R
sed -i "s/^  v.object({ ...envelope, type: v.literal('revoked') }),/&\n  v.object({ ...envelope, type: v.literal('ghost') }),/" apps/bff/src/platform/sync-message.ts; git diff --stat; echo "M| 6 SyncMessage에 종류를 더함(receive는 그대로)"; tc $R
python3 - <<'P'
import json
j=json.load(open('biome.json')); j['linter']['rules']['nursery']={'useExhaustiveSwitchCases':{'level':'error','options':{'requireExplicitCase':True}}}
json.dump(j,open('biome.json','w'),indent=2)
P
bl() { biome lint --max-diagnostics=100 --colors=off apps packages scripts 2>&1 | grep -aE 'nursery|Checked|Found|onfig|nknown|property' | cut -c1-170; echo "M|   (끝)"; }
echo "M| 7 biome 규칙, receive가 빠뜨림"; bl; git checkout -q -- apps
echo "M| 8 biome 규칙, 바꾸지 않은 PR"; time bl
sed -i "$add" $S; sed -i "s/^    case 'projects':\$/    default:/" $T; echo "M| 9 biome 규칙, default로 빠뜨림"; bl; back $R
sed -i "s/^    case 'projects':\$/    default:/" $T; echo "M| 10 biome 규칙, 종류를 더하지 않고 default만"; bl; back $R; git checkout -q -- biome.json
exit 0
