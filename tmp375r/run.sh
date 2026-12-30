set -uo pipefail
export NO_COLOR=1 PATH=$PWD/node_modules/.bin:$PWD/apps/web/node_modules/.bin:$PATH
export ADD=$(grep -oP "addProject: '\K[^']+" apps/web/src/shared/i18n/ko.ts)
main() { git fetch -q --depth=1 origin main; git log -1 --format='## main %h' FETCH_HEAD; git rm -rqf --cached apps/web/src; rm -r apps/web/src; git checkout -q FETCH_HEAD -- apps/web/src; }
build() { (cd apps/web; rm -rf .output; NODE_ENV=production bun run build > /tmp/b 2>&1 || tail -30 /tmp/b); rm -rf /tmp/$1; cp -r apps/web/.output/public/assets /tmp/$1; for f in /tmp/$1/*.js; do echo "$(stat -c%s $f) $(stat -c%s $f.br) $(basename $f)"; done | sort -rn | awk -v n=$1 '{a+=$1;b+=$2} NR<=4{print "##",n,$0} END{print "##",n,"합",a,b,NR}'; }
case $1 in
 types) cp tmp375r/probe.tsx apps/web/src/shared/probe.tsx
  probe() { (cd apps/web; tsc --noEmit > /tmp/t; for l in $(grep -oP 'label="\K[A-Za-z_]+' src/shared/probe.tsx); do n=$(grep -n "label=\"$l\"" src/shared/probe.tsx | cut -d: -f1); echo "## $1 $l: $(grep "probe.tsx($n," /tmp/t | cut -c1-230 | tr '\n' ' ')"; done); }
  probe 지금; sed -i 's/handleChange: (value: string) => void/handleChange(value: string): void/' apps/web/src/shared/form-text-field.tsx; probe 메서드; git checkout -q HEAD -- apps/web/src/shared/form-text-field.tsx
  sed -i 's/\[K in TName\]?:/[K in TName]:/' apps/web/src/shared/form-text-field.tsx; probe 필수키;;
 mut) python3 tmp375r/mut.py ;;
 web) (cd apps/web; tsc --noEmit; echo "## tsc $?"; vitest run > /tmp/v 2>&1; echo "## web $?"; grep -aE 'Tests |Test Files ' /tmp/v | sed 's/^/## /') ;;
 use) case $2 in
   ctl) sed -i 's/, messages\[field.name\])/)/; s/, messages, \.\.\.textField/, messages: _messages, ...textField/' apps/web/src/shared/form-text-field.tsx; git diff -U0 -- apps | grep '^[+-]' | sed 's/^/## /' ;;
   old) main ;;
  esac
  build $2; bun tmp375r/use.ts /tmp/s.json
  python3 -c "
import json,hashlib
for k,v in json.load(open('/tmp/s.json')).items(): print('## [sha]',hashlib.sha256(json.dumps(v,sort_keys=True).encode()).hexdigest()[:16],k)" ;;
esac
exit 0
