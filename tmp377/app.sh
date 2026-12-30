f=scripts/chrome.ts; mode=$1; times=$2; delay=$3
[ "$mode" = old ] && git show b71a5ff:$f > $f
if [ "$delay" != 0 ]; then
python3 - "$delay" <<'P'
import sys
f='scripts/chrome.ts'; s=open(f).read()
a="      await waitFor(async () => {\n        if ("
assert s.count(a)==1
open(f,'w').write(s.replace(a,f"      await Bun.sleep({sys.argv[1]});\n"+a))
P
fi
git diff --stat
for i in $(seq $times); do echo "== $mode delay=$delay #$i"; bun test ./scripts/signed-in-screens.test.ts 2>&1 | grep -E "\(fail\)|^ *[0-9]+ (pass|fail)|바뀌지 않았다|Ran " ; done
