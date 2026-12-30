f=scripts/chrome.ts; cp $f /tmp/new.ts
run() { echo "== $1"; bun test ./scripts/chrome.test.ts 2>&1 | grep -aE "\((pass|fail)\)|error:|^ *[0-9]+ (pass|fail)|Ran " | cut -c1-200 | sort -u; cp /tmp/new.ts $f; }
m() { python3 - "$2" "$3" <<'P'
import sys
a,b=sys.argv[1:]; f='scripts/chrome.ts'; s=open(f).read(); assert s.count(a)==1,a; open(f,'w').write(s.replace(a,b))
P
run "$1"; }
case $1 in
a) run new; run new2; run new3; git show b71a5ff:$f > $f; run "old code"
   m "clear set each document" "shownLoaderIds.add(params.frame.loaderId);" "{ shownLoaderIds.clear(); shownLoaderIds.add(params.frame.loaderId); }";;
b) m "only the first document" "shownLoaderIds.add(params" "shownLoaderIds.size || shownLoaderIds.add(params"
   m "never remember" "shownLoaderIds.add(params.frame.loaderId);" "undefined;"
   m "ignore errorText" "if (errorText) throw" "if (false) throw";;
c) m "any shown document" "!shownLoaderIds.has(loaderId)" "!shownLoaderIds.size && loaderId"
   m "no wait" "!shownLoaderIds.has(loaderId)" "false && loaderId"
   m "child frames too" " && !params.frame.parentId" ""
   m "wait for one more document" "await waitFor(async () => {
        if (" "const before = shownLoaderIds.size; await waitFor(async () => {
        if (shownLoaderIds.size < before + 1 || "
   node_modules/.bin/tsc --noEmit -p scripts && node_modules/.bin/biome check scripts .github && bun test ./scripts/ci/pr-check-steps.test.ts 2>&1 | tail -4;;
esac
