import subprocess, sys
E = 'apps/web/src/entities/task/'
s = subprocess.run(['git', 'show', '5a79d26:' + E + 'server-cache.ts'], capture_output=True, text=True, check=True).stdout
if 'wrap' in sys.argv:
    for a, b in [("transport.snapshot(scope, abort.signal)", "fetchSnapshot(scope)"), ("transport.snapshot(entry.scope, abort.signal)", "fetchSnapshot(entry.scope)"), ("transport.snapshot({ kind: 'projects' }, abort.signal)", "fetchSnapshot({ kind: 'projects' })")]:
        assert s.count(a) == 1; s = s.replace(a, b)
    a = "  async function installSnapshot("; assert s.count(a) == 1
    s = s.replace(a, "  async function fetchSnapshot(scope: TaskScope): Promise<TaskRangeResponse> {\n    const snapshot = await transport.snapshot(scope, abort.signal);\n    assertActive();\n    return snapshot;\n  }\n\n" + a)
open(E + 'old-server-cache.ts', 'w').write(s)
if 'clear-first' in sys.argv:
    p = E + 'server-cache.ts'; n = open(p).read(); a = "      await db.cleanup();\n      scopes.clear();"; assert n.count(a) == 1
    open(p, 'w').write(n.replace(a, "      scopes.clear();\n      await db.cleanup();"))
