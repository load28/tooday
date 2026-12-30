f=scripts/chrome.ts; [ "$1" = old ] && git show b71a5ff:$f > $f
if [ $2 != 0 ]; then python3 - $2 <<'P'
import sys
f='scripts/chrome.ts'; s=open(f).read(); a="      await waitFor(async () => {\n        if ("
assert s.count(a)==1; open(f,'w').write(s.replace(a,f"      await Bun.sleep({sys.argv[1]});\n"+a))
P
fi
for i in $(seq $3); do bun -e 'const r=new Bun.RedisClient("redis://localhost:6379"); await r.send("FLUSHALL",[]); r.close()'
bun test ./scripts/signed-in-screens.test.ts 2>&1 | grep -aE "\(fail\)|^ *[0-9]+ (pass|fail)|error:.*바뀌지|Ran " | cut -c1-200; done
