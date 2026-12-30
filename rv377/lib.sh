f=scripts/chrome.ts; cp $f /tmp/new.ts
sub() { python3 - "$1" "$2" <<'P'
import sys
a,b=sys.argv[1:]; f='scripts/chrome.ts'; s=open(f).read(); assert s.count(a)==1,a; open(f,'w').write(s.replace(a,b))
P
}
use() { cp /tmp/new.ts $f
case $1 in
old) git show 35a08be:$f > $f;;
any) sub '!shownLoaderIds.has(loaderId)' '!shownLoaderIds.size && loaderId';;
nowait) sub '!shownLoaderIds.has(loaderId)' 'false && loaderId';;
child) sub ' && !params.frame.parentId' '';;
esac; }
slow() { sub '      await waitFor(async () => {
        if (' "      await Bun.sleep($1);
      await waitFor(async () => {
        if ("; }
flush() { bun -e 'const r=new Bun.RedisClient("redis://localhost:6379"); await r.send("FLUSHALL",[]); r.close()'; }
app() { bun test ./scripts/signed-in-screens.test.ts 2>&1 | grep -aE "\(fail\)|^ *[0-9]+ (pass|fail)|^error:|Expected|Received|Ran " | cut -c1-230; }
