import os, subprocess
from concurrent.futures import ThreadPoolExecutor
F = 'apps/web/src/entities/task/held-scopes.ts'
C = 'apps/web/src/entities/task/server-cache.ts'
M = [
 ('놓아도 버리지 않음', F, "          expireLater(entry);\n        },", "        },"),
 ('받은 뒤 버리기를 걸지 않음', F, "      entry.pending = undefined;\n      expireLater(entry);", "      entry.pending = undefined;"),
 ('처음 채운 범위에 버리기를 걸지 않음', F, "    entry.loaded = true;\n    expireLater(entry);", "    entry.loaded = true;"),
 ('다시 잡아도 타이머를 멈추지 않음', F, "      entry.refs++;\n      clearTimeout(entry.expiry);", "      entry.refs++;"),
 ('놓을 때 앞선 타이머를 멈추지 않음', F, "  function expireLater(entry: HeldScope) {\n    clearTimeout(entry.expiry);\n", "  function expireLater(entry: HeldScope) {\n"),
 ('잡고 있어도 버림', F, "if (entry.refs > 0 || !isHeld(entry)) return;", "if (!isHeld(entry)) return;"),
 ('비운 범위에도 타이머', F, "if (entry.refs > 0 || !isHeld(entry)) return;", "if (entry.refs > 0) return;"),
 ('비운 뒤 온 답을 씀', F, "      if (!isHeld(entry)) return;\n      await", "      await"),
 ('세션이 끝난 것을 보지 않음', F, "!signal.aborted && ", ""),
 ('키만 보고 같은 범위로 침', F, "held.get(scopeKey(entry.scope)) === entry", "held.has(scopeKey(entry.scope))"),
 ('넣기 전에 받은 것으로 침', F, "      await install(snapshot);\n      entry.loaded = true;", "      entry.loaded = true;\n      await install(snapshot);"),
 ('실패해도 받은 것으로 침', F, "      entry.pending = undefined;\n", "      entry.pending = undefined;\n      entry.loaded = true;\n"),
 ('실패한 요청을 붙잡음', F, "      entry.pending = undefined;\n", ""),
 ('잡을 때마다 새로 받음', F, "entry.pending ??= read", "entry.pending = read"),
 ('버린 뒤 알리지 않음', F, "      onExpire();\n", ""),
 ('버리기 전에 알림', F, "      held.delete(scopeKey(entry.scope));\n      onExpire();", "      onExpire();\n      held.delete(scopeKey(entry.scope));"),
 ('비울 때 타이머를 남김', F, "      for (const entry of held.values()) clearTimeout(entry.expiry);\n", ""),
 ('비워도 목록이 남음', F, "clearTimeout(entry.expiry);\n      held.clear();", "clearTimeout(entry.expiry);"),
 ('받아 둔 것만 필요한 업무로 봄', F, "[...held.values()].some(({ scope }) =>", "[...held.values()].filter((e) => e.loaded).some(({ scope }) =>"),
 ('받는 중인 것도 받아 둔 범위로 봄', F, ".filter((entry) => entry.loaded)", ""),
 ('읽기 순서를 지키지 않음', C, "{ gcTime, signal: abort.signal, read, fetch", "{ gcTime, signal: abort.signal, read: (work) => work(), fetch"),
 ('원본을 정리할 때 비우지 않음', C, "              taskRows.detach();\n              scopes.clear();", "              taskRows.detach();"),
 ('세션을 끝낼 때 비우지 않음', C, "      feed.disconnect();\n      scopes.clear();", "      feed.disconnect();"),
 ('놓기를 부르지 않음', C, "              holds.get(subset)?.release();\n", ""),
 ('액션 중에도 정리', C, "    if (pendingActions > 0) return;\n", ""),
 ('늦은 응답의 세션을 보지 않음', C, "abort.signal);\n    assertActive();\n    return snapshot;", "abort.signal);\n    return snapshot;"),
 ('새 범위의 커서로 덮음', C, "cursor ??= snapshot.cursor;", "cursor = snapshot.cursor;"),
 ('다시 맞출 때 받아 둔 범위를 빼먹음', C, "...taskScopes]", "...taskScopes.slice(0, 0)]"),
 ('다시 잡힌 새 범위까지 받은 것으로 침(옛 코드)', F, "      entry.loaded = true;\n    }).finally", "      const now = held.get(scopeKey(entry.scope));\n      if (now) now.loaded = true;\n    }).finally"),
 ('읽기 차례가 끝난 뒤에 받았다고 남김', F, "      entry.loaded = true;\n    }).finally(() => {", "    }).then(() => {\n      if (isHeld(entry)) entry.loaded = true;\n    }).finally(() => {"),
 ('놓아도 참조 수가 줄지 않음', F, "          entry.refs--;\n", ""),
 ('잡아도 참조 수가 늘지 않음', F, "      entry.refs++;\n", ""),
 ('gcTime의 절반에 버림', F, "}, gcTime);", "}, gcTime / 2);"),
 ('받아 둔 것도 다시 받음', F, "ready: entry.loaded ? true : load(entry)", "ready: load(entry)"),
 ('초기 범위를 넘기지 않음', C, "    options.initial?.scopes,\n  );", "    [],\n  );"),
 ('스냅샷을 넣고 SSE를 잇지 않음', C, "cursor ??= snapshot.cursor;\n    connect();", "cursor ??= snapshot.cursor;"),
 ('다시 맞출 때 projects를 두 번 받음', C, ".filter((scope) => scope.kind !== 'projects')", ""),
 ('놓은 표를 지우지 않음', C, "              holds.delete(subset);\n", ""),
 ('버린 뒤 행을 정리하지 않음', C, "onExpire: prune", "onExpire: () => {}"),
 ('프로젝트 원본이 끝난 뒤의 답을 씀', C, "              if (!active) return;\n              await", "              await"),
]
TESTS = 'src/entities/task/held-scopes.test.ts src/entities/task/server-cache.test.ts'
root = os.getcwd(); base = os.path.dirname(root) + '/mut'; os.makedirs(base)
env = {**os.environ, 'NO_COLOR': '1'}
def sh(cmd, d, more={}):
    try:
        r = subprocess.run(cmd, shell=True, cwd=f'{d}/apps/web', capture_output=True, text=True, stdin=subprocess.DEVNULL, timeout=240, env={**env, **more})
        return r.returncode, r.stdout + r.stderr
    except subprocess.TimeoutExpired: return 124, '시간 초과'
def one(arg):
    i, (name, path, old, new) = arg
    d = f'{base}/{i}'; p = f'{d}/{path}'
    src = open(path).read()
    if src.count(old) != 1: return name, None, None, [f'옛 문자열 {src.count(old)}개: {old}']
    subprocess.run(['cp', '-al', root, d], check=True)
    os.unlink(p); open(p, 'w').write(src.replace(old, new))
    code, out = sh(f'node_modules/.bin/vitest run --reporter=verbose {TESTS}', d)
    cmp_code, _ = sh('bun test src/entities/task/compare.test.ts', d, {'RANDOM': '1500', 'LEN': '14', 'SEED': str(i % 2)})
    lines = [l.strip() for l in out.splitlines()]
    return name, code, cmp_code, [l for l in lines if l.startswith(('Tests', 'Test Files', '×', '✗', '시간'))]
alive = []; bad = []
with ThreadPoolExecutor(4) as ex:
    for name, code, cmp_code, lines in ex.map(one, enumerate(M)):
        print('오류' if code is None else '잡음' if code else '살음', '| 비교', '다름' if cmp_code else '같음', '|', name, flush=True)
        for l in lines: print('    ', l[:170], flush=True)
        if code is None: bad.append(name)
        elif code == 0: alive.append(name)
print(len(M), '개, 살아남음:', alive, '오류:', bad)
