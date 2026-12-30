f=scripts/chrome.ts; mode=$1; delay=$2
[ "$mode" = old ] && git show b71a5ff:$f > $f
python3 - "$delay" "$mode" <<'P'
import sys
delay,mode=sys.argv[1:]
f='scripts/chrome.ts'; s=open(f).read()
if delay!='0':
    a="      await waitFor(async () => {\n        if ("
    assert s.count(a)==1
    s=s.replace(a,f"      await Bun.sleep({delay});\n"+a)
if mode=='trace':
    a="    if (method === 'Page.frameNavigated'"
    assert s.count(a)==1
    s=s.replace(a,"    if (method === 'Page.frameNavigated' && params?.frame && !params.frame.parentId) console.log('TRACE   nav', params.frame.loaderId.slice(0, 4), new URL((params.frame as unknown as { url: string }).url).pathname, performance.now().toFixed());\n"+a)
    a="      errors = [];\n"
    s=s.replace(a,a+"      console.log('TRACE open', new URL(address).pathname, performance.now().toFixed());\n")
open(f,'w').write(s)
P
bun test ./scripts/signed-in-screens.test.ts 2>&1 | grep -E "TRACE|\((pass|fail)\)|^ *[0-9]+ (pass|fail)|error:.*바뀌지|Ran " | cut -c1-150
