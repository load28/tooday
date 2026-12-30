new=scripts/chrome.ts; cp $new /tmp/new.ts; git show b71a5ff:scripts/chrome.ts > /tmp/old.ts
google-chrome --version
use() { sed "s/timeoutMs = 20_000/timeoutMs = ${2:-20_000}/" "$1" > $new; }
use /tmp/new.ts; bun tmp377/probe.ts 1 warm
use /tmp/old.ts 1_000; bun tmp377/probe.ts 100 old
use /tmp/new.ts 1_000; bun tmp377/probe.ts 100 new
python3 - <<'P'
s=open('/tmp/new.ts').read()
a="if (!shownLoaderIds.has(loaderId))"; assert a in s
open('/tmp/nowait.ts','w').write(s.replace(a,"if (false)"))
P
use /tmp/nowait.ts 1_000; bun tmp377/probe.ts 100 nowait
sed "s/^\( *\)if (id !== undefined) waiting/\1if (method?.startsWith('Page.frameNavigated') || message.result?.loaderId) console.log(performance.now().toFixed(1), method ?? 'answer', params?.frame?.loaderId ?? message.result?.loaderId);\n&/" /tmp/new.ts > $new
bun tmp377/probe.ts 3 order
cp /tmp/new.ts $new
