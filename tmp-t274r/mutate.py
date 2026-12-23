import os, subprocess
from concurrent.futures import ThreadPoolExecutor
F = 'apps/web/src/entities/task/held-scopes.ts'
C = 'apps/web/src/entities/task/server-cache.ts'
MARK = "      await install(snapshot);\n      markLoaded(entry.scope);"
M = [
 ('R1 되돌림', C, "      await db.cleanup();\n      scopes.clear();", "      scopes.clear();\n      await db.cleanup();"),
 ('세션 끝에서 비우지 않음', C, "      await db.cleanup();\n      scopes.clear();", "      await db.cleanup();"),
 ('시안의 표시 규칙', F, "      markLoaded(entry.scope);\n", "      entry.loaded = true;\n"),
 ('[절반] 다시 잡힌 항목이 받는 중이면 표시하지 않음', F, "    if (entry) entry.loaded = true;\n  }", "    if (entry && entry.refs > 0) entry.loaded = true;\n  }"),
 ('[절반] 넣은 뒤 버려졌으면 표시하지 않음', F, MARK, "      await install(snapshot);\n      if (isHeld(entry)) markLoaded(entry.scope);"),
 ('[절반] 다 받은 범위만 놓을 때 버리기를 건다', F, "          entry.refs--;\n          expireLater(entry);", "          entry.refs--;\n          if (entry.loaded) expireLater(entry);"),
 ('[절반] 받는 중인 범위는 다시 잡아도 타이머를 둠', F, "      entry.refs++;\n      clearTimeout(entry.expiry);", "      entry.refs++;\n      if (entry.loaded) clearTimeout(entry.expiry);"),
 ('[절반] 받아 둔 범위는 다시 잡아도 타이머를 둠', F, "      entry.refs++;\n      clearTimeout(entry.expiry);", "      entry.refs++;\n      if (!entry.loaded) clearTimeout(entry.expiry);"),
 ('[절반] 타이머를 조건 뒤에서 멈춤', F, "    clearTimeout(entry.expiry);\n    if (entry.refs > 0 || !isHeld(entry)) return;", "    if (entry.refs > 0 || !isHeld(entry)) return;\n    clearTimeout(entry.expiry);"),
 ('[절반] 실패하면 버리기를 걸지 않음', F, "      entry.pending = undefined;\n      expireLater(entry);", "      entry.pending = undefined;\n      if (entry.loaded) expireLater(entry);"),
 ('[절반] 받는 중인 범위는 비우지 않음', F, "      held.clear();", "      for (const [key, entry] of held) if (!entry.pending) held.delete(key);"),
 ('[절반] 받아 둔 범위는 비우지 않음', F, "      held.clear();", "      for (const [key, entry] of held) if (!entry.loaded) held.delete(key);"),
 ('[절반] 받아 둔 범위의 타이머만 멈춤', F, "      for (const entry of held.values()) clearTimeout(entry.expiry);", "      for (const entry of held.values()) if (entry.loaded) clearTimeout(entry.expiry);"),
 ('[절반] 놓은 범위의 업무는 덮지 않음', F, "[...held.values()].some(({ scope }) =>", "[...held.values()].some(({ scope, refs }) => refs > 0 &&"),
 ('[절반] 놓은 범위는 받아 둔 목록에서 뺌', F, "(entry) => entry.loaded)", "(entry) => entry.loaded && entry.refs > 0)"),
 ('[절반] 다 받은 범위를 버릴 때만 알림', F, "      onExpire();", "      if (entry.loaded) onExpire();"),
 ('[절반] 초기 범위는 첫 번째만 버리기를 건다', F, "    entry.loaded = true;\n    expireLater(entry);\n  }", "    entry.loaded = true;\n    if (scope === initial[0]) expireLater(entry);\n  }"),
 ('[절반] 세션이 끝난 것을 받을 때만 봄', F, "!signal.aborted && held.get(scopeKey(entry.scope)) === entry;", "held.get(scopeKey(entry.scope)) === entry;"),
 ('[절반] 버려진 항목의 요청은 지우지 않음', F, "      entry.pending = undefined;\n", "      if (isHeld(entry)) entry.pending = undefined;\n"),
 ('실패한 범위를 바로 버림', F, "    }).finally(() => {", "    }).catch((e) => { held.delete(scopeKey(entry.scope)); throw e; }).finally(() => {"),
 ('받기를 읽기 순서 밖에서 함', F, "    entry.pending ??= read(async () => {\n      const snapshot = await fetch(entry.scope);", "    const early = entry.pending ? undefined : fetch(entry.scope);\n    entry.pending ??= read(async () => {\n      const snapshot = await (early as Promise<TaskRangeResponse>);"),
 ('넣기를 기다리지 않음', F, "      await install(snapshot);", "      void install(snapshot);"),
 ('초기 범위를 잡은 것으로 셈', F, "{ scope, refs: 0, loaded: false }", "{ scope, refs: initial.includes(scope) ? 1 : 0, loaded: false }"),
 ('[절반] 다시 맞출 때만 세션을 보지 않음', C, "      snapshots.push(await fetchSnapshot(scope));", "      snapshots.push(await transport.snapshot(scope, abort.signal));"),
 ('[절반] 프로젝트를 받을 때만 세션을 보지 않음', C, "await fetchSnapshot({ kind: 'projects' });", "await transport.snapshot({ kind: 'projects' }, abort.signal);"),
 ('커서를 정하기 전에 SSE를 이음', C, "    cursor ??= snapshot.cursor;\n    connect();", "    connect();\n    cursor ??= snapshot.cursor;"),
 ('범위에 기본 gcTime을 넘김', C, "{ gcTime, signal: abort.signal, read, fetch", "{ gcTime: TASK_GC_MS, signal: abort.signal, read, fetch"),
 ('세션 신호를 넘기지 않음', C, "signal: abort.signal, read, fetch", "signal: new AbortController().signal, read, fetch"),
 ('원본을 정리할 때 행보다 먼저 비움', C, "              taskRows.detach();\n              scopes.clear();", "              scopes.clear();\n              taskRows.detach();"),
 ('잡기 전에 표를 남기지 않음', C, "              holds.set(subset, hold);\n", ""),
]
T = 'src/entities/task/held-scopes.test.ts src/entities/task/server-cache.test.ts src/entities/task/server-cache-render.test.tsx'
root = os.getcwd(); base = os.path.dirname(root) + '/mutr'; os.makedirs(base)
env = {**os.environ, 'NO_COLOR': '1'}
def sh(cmd, d, more={}):
    try:
        r = subprocess.run(cmd, shell=True, cwd=f'{d}/apps/web', capture_output=True, text=True, stdin=subprocess.DEVNULL, timeout=240, env={**env, **more})
        return r.returncode, r.stdout + r.stderr
    except subprocess.TimeoutExpired: return 124, '시간 초과'
def one(arg):
    i, (name, path, old, new) = arg
    d = f'{base}/{i}'; p = f'{d}/{path}'; src = open(path).read()
    if src.count(old) != 1: return name, None, None, [f'옛 문자열 {src.count(old)}개']
    subprocess.run(['cp', '-al', root, d], check=True)
    os.unlink(p); open(p, 'w').write(src.replace(old, new))
    code, out = sh(f'node_modules/.bin/vitest run --reporter=verbose {T}', d)
    if os.environ.get('ONLY'): return name, code, 0, [l.strip()[:150] for l in out.splitlines() if l.strip().startswith(('Tests', '×'))]
    subprocess.run(['cp', f'{root}/tmp-t274r/cmp.test.ts.txt', f'{d}/apps/web/src/entities/task/cmp.test.ts'])
    c, cout = sh('bun test src/entities/task/cmp.test.ts', d, {'ORDERS': '500', 'LEN': '40', 'RSEED': '138'})
    lines = [l.strip() for l in out.splitlines()]
    return name, code, c, [l for l in lines if l.startswith(('Tests', '×', '✗', '시간'))][:5] + [l[:200] for l in cout.splitlines() if l.startswith('무작위')]
import re
if os.environ.get('ONLY'): M = [m for m in M if any(k in m[0] for k in os.environ['ONLY'].split('|'))]
alive = []
with ThreadPoolExecutor(4) as ex:
    for name, code, c, lines in ex.map(one, enumerate([('기준', F, 'gcTime);', 'gcTime);')] + M)):
        print('오류' if code is None else '잡음' if code else '살음', '| 비교', '다름' if c else '같음', '|', name, flush=True)
        for l in lines: print('    ', l[:190], flush=True)
        if code == 0: alive.append(name)
print(len(M), '살아남음:', alive)
