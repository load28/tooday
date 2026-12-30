set -uo pipefail
export NO_COLOR=1 PATH=$PWD/node_modules/.bin:$PWD/apps/web/node_modules/.bin:$PATH
export ADD=$(grep -oP "addProject: '\K[^']+" apps/web/src/shared/i18n/ko.ts)
sizes() { for f in apps/web/.output/public/assets/*.js; do echo "$(stat -c%s $f) $(stat -c%s $f.br) $(basename $f | sed -E 's/-[^-]{8}\.js$//')"; done | sort -rn | awk '{a+=$1;b+=$2;if(NR<=4||/form|login|signup|settings|projects/)print "##",$0} END{print "## 합",a,b,NR}'; }
main() { git fetch -q --depth=1 origin main; git log -1 --format='## main %h' FETCH_HEAD; git rm -rqf --cached apps/web/src; rm -r apps/web/src; git checkout -q FETCH_HEAD -- apps/web/src; }
build() { (cd apps/web; rm -rf .output; NODE_ENV=production bun run build > /tmp/b 2>&1 || tail -30 /tmp/b); sizes; }
case $1 in
 check) biome check --write --diagnostic-level=error apps/web 2>&1 | tail -30; git diff -- apps
  (bun run typecheck > /tmp/t 2>&1; echo "## typecheck $?"; grep -E 'error' /tmp/t | head -20) & (bun run lint:deps > /tmp/l 2>&1; echo "## lint:deps $?"; tail -3 /tmp/l) & wait
  (cd apps/web; vitest run > /tmp/v 2>&1; echo "## web test $?"; grep -E 'Tests|Test Files| FAIL |Error:|❯ src' /tmp/v | sort -u | head -30) ;;
 mut) python3 tmp375/mut.py $2 ;;
 old) main; git checkout -q HEAD -- apps/web/src/features/auth/signup-screen.test.tsx
  (cd apps/web; vitest run src/features/auth/signup-screen.test.tsx 2>&1 | grep -E 'Tests| FAIL ' | sort -u | sed 's/^/## 새 가입 테스트를 옛 코드에: /')
  f=apps/web/src/features/auth/signup-screen.tsx; sed -i 's/messages\.name)/messages.email)/' $f; git diff --stat -- $f
  (cd apps/web; tsc --noEmit | head -3; vitest run 2>&1 | grep -E 'Tests| FAIL ' | sort -u | sed 's/^/## 옛 코드의 이름 칸에 이메일 문구: /') ;;
 fields) build; bun tmp375/fields.ts /tmp/new.json; cp -r apps/web/src /tmp/newsrc; main; build; bun tmp375/fields.ts /tmp/old.json
  cmp /tmp/new.json /tmp/old.json && echo "## 새 화면과 옛 화면의 폼이 글자까지 같음"; sha256sum /tmp/new.json /tmp/old.json; diff /tmp/new.json /tmp/old.json | cut -c1-600 | head -20 ;;
esac
exit 0
