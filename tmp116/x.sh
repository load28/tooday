export NO_COLOR=1
build() { (cd apps/web; rm -rf .output; NODE_ENV=production bun run build > /tmp/b 2>&1 || tail -20 /tmp/b); rm -rf /tmp/out-$1; cp -r apps/web/.output /tmp/out-$1; }
names() { sed -E 's/\x1b\[[0-9;]*m//g; s/ \[[0-9.]+ms\]//; s/[0-9a-f]{8}-[0-9a-f-]{27}/UUID/g' $1 | grep -aE '^\((pass|fail|skip)\)' | sort; }
diffout() { git add -A apps; echo "@@B64"; git diff --cached | xz -9 | base64 -w 200; echo "@@END"; }
case $1 in
entry) git reset -q --hard; for l in $2; do [ $l = main ] || git apply tmp116/$l.diff; build $l; git checkout -q apps; git clean -fdq apps/web/src; done; timeout 500 bun tmp116/entry.ts $2 ;;
t365) (cd apps/bff; bun test > /tmp/o 2>&1; tail -5 /tmp/o); git apply tmp116/T365.diff; biome check --write apps/bff/src 2>&1 | tail -30; bun run typecheck 2>&1 | grep -E "error|Tasks:"; bun run lint:deps 2>&1 | grep -E "✘|error|no dep"; (cd apps/bff; bun test > /tmp/n 2>&1; tail -5 /tmp/n)
 names /tmp/o | sed -E 's/스토어 포트 계약 — //' | sort > /tmp/o1; names /tmp/n | sort > /tmp/n1; diff /tmp/o1 /tmp/n1 && echo "## 이름 같음 $(wc -l < /tmp/o1)"; wc -l apps/bff/src/modules/auth/adapters/*.ts apps/bff/src/modules/auth/adapters/*/*.ts; diffout ;;
t367) build main; ls -l apps/web/.output/public/assets/*.js | awk '{print $5,$9}' > /tmp/m; git apply tmp116/T367.diff; bun install 2>&1 | tail -3; git diff --stat; build T367
 for l in main T367; do echo "## $l"; for f in /tmp/out-$l/public/assets/*.js; do echo "$(stat -c%s $f) $(stat -c%s $f.br 2>/dev/null) $(basename $f | sed -E 's/-[^-]{8}\.js$//')"; done | sort -rn | awk '{a+=$1;b+=$2; if(NR<=14)print} END{print "합",a,b,NR}'; done
 biome check --write apps/web/src 2>&1 | tail -20; bun run typecheck 2>&1 | grep -E "error|Tasks:"; (cd apps/web && vitest run 2>&1 | grep -E 'Tests|FAIL|Error:' | sort -u | head -30); cp tmp116/time.old.ts apps/web/src/shared/time-old.ts; cp tmp116/same.test.ts apps/web/src/shared/; git show HEAD:apps/web/package.json > apps/web/package.json; bun install > /dev/null 2>&1; for z in Asia/Seoul UTC America/Santiago Africa/Cairo Pacific/Apia; do (cd apps/web && TZ=$z vitest run src/shared/same.test.ts 2>&1 | grep -E 'Tests|##|Assert|expected' | head -12); done; rm apps/web/src/shared/{time-old,same.test}.ts; git checkout -q bun.lock apps/web/package.json; git apply tmp116/T367.pkg.diff; bun install >/dev/null 2>&1; git add -A bun.lock; diffout ;;
esac
