set -uo pipefail
S=apps/web/src/entities/task/summaries.ts
python3 - <<'P'
s=open('scripts/chrome.ts').read()
def rep(a,b):
    global s
    assert s.count(a)==1,(a,s.count(a)); s=s.replace(a,b)
rep("    if (id !== undefined) waiting.get(id)?.(message);","    if (id !== undefined) waiting.get(id)?.(message);\n    else for (const listener of listeners) listener(method ?? '', params as never);")
rep("  const waiting = new Map","  const listeners = new Set<(method: string, params: any) => void>();\n  const waiting = new Map")
rep("  return {\n    evaluate,","  return {\n    send,\n    listen(listener: (method: string, params: any) => void) { listeners.add(listener); return () => listeners.delete(listener); },\n    evaluate,")
open('tmp319/chrome-lib.ts','w').write(s)
P
build() { (cd apps/web && NODE_ENV=production bun run build > /tmp/build.log 2>&1) || tail -30 /tmp/build.log; mv apps/web/.output "apps/web/.output-$1"; }
if [ $1 = pr ]; then build pr; else git show 3236026:$S > $S; build main; git checkout -q HEAD -- $S; fi
timeout 600 bun --no-install tmp319/chrome-run.ts $1
exit 0
