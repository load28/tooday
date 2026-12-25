set -uo pipefail
export NO_COLOR=1 PATH=$PWD/node_modules/.bin:$PWD/apps/web/node_modules/.bin:$PATH
S=apps/web/src/shared; ZONES="Asia/Seoul UTC America/Santiago Africa/Cairo Pacific/Apia"
withold() { git fetch -q --depth=1 origin main; git log -1 --format='## main %h' FETCH_HEAD; git checkout -q FETCH_HEAD -- apps/web/package.json bun.lock; git show FETCH_HEAD:$S/time.ts > $S/time-old.ts; }
sizes() { for f in apps/web/.output/public/assets/*.js; do echo "$(stat -c%s $f) $(stat -c%s $f.br) $(basename $f | sed -E 's/-[^-]{8}\.js$//')"; done | sort -rn | awk '{a+=$1;b+=$2;if(NR<=6)print "##",$0} END{print "## 합",a,b,NR}'; }
case $1 in
 probe) withold; bun install --frozen-lockfile 2>&1 | tail -1; sed "s#@tooday/shared/fields-probe#../../../../packages/shared/src/fields#" tmp367/probe.test.ts.txt > $S/probe.test.ts; (cd apps/web; vitest run src/shared/probe.test.ts 2>&1 | grep -E '^##|Tests|rror'); for b in chrome firefox; do timeout 100 bun tmp367/browser.ts $b Asia/Seoul & done; wait ;;
 size) [ $2 = main ] && { withold; rm $S/time-old.ts; git show FETCH_HEAD:$S/time.ts > $S/time.ts; }; bun install --frozen-lockfile 2>&1 | tail -2; (cd apps/web; NODE_ENV=production bun run build > /tmp/b 2>&1 || tail -20 /tmp/b); sizes ;;
 mut) bun install --frozen-lockfile 2>&1 | tail -1; python3 tmp367/mut.py $2 $3 ;;
 check) cp bun.lock /tmp/hand.lock; withold; rm $S/time-old.ts; git show HEAD:apps/web/package.json > apps/web/package.json; bun install 2>&1 | tail -3; cmp bun.lock /tmp/hand.lock && echo "## bun install이 만든 lock과 같음"; cp /tmp/hand.lock bun.lock; bun install --frozen-lockfile 2>&1 | tail -1
  (bun run typecheck > /tmp/t 2>&1; echo "## typecheck $?"; grep -E 'error' /tmp/t | head) & (bun run lint:deps > /tmp/l 2>&1; echo "## lint:deps $?"; tail -3 /tmp/l) & (biome check apps/web > /tmp/c 2>&1; echo "## biome $?"; tail -5 /tmp/c) & wait
  (cd apps/web; vitest run > /tmp/v 2>&1; echo "## web test $?"; grep -E 'Tests|Test Files| FAIL ' /tmp/v | sort -u) ;;
 same) withold; bun install --frozen-lockfile 2>&1 | tail -1; cp tmp367/same.test.ts.txt $S/same.test.ts
  for z in $ZONES; do (cd apps/web; TZ=$z vitest run src/shared/same.test.ts > /tmp/s-${z//\//_} 2>&1; echo "## node $z $? $(grep -hE 'Tests|문구' /tmp/s-${z//\//_} | tr '\n' ' ')"; grep -E 'Assert|expected' /tmp/s-${z//\//_} | head -5) & done; wait
  cp $S/time.ts /tmp/new.ts; cp $S/time-old.ts $S/time.ts; (cd apps/web; vitest run src/shared/time.test.ts 2>&1 | grep -E 'Tests| FAIL ' | sed 's/^/## 새 테스트를 옛 코드에: /'); cp /tmp/new.ts $S/time.ts
  which firefox google-chrome; for b in chrome firefox; do timeout 100 bun tmp367/browser.ts $b Asia/Seoul; for z in UTC America/Santiago Africa/Cairo Pacific/Apia; do timeout 120 bun tmp367/browser.ts $b $z & done; wait; done ;;
esac
exit 0
