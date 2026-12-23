import os, subprocess
from concurrent.futures import ThreadPoolExecutor
F = 'apps/web/src/shared/command-mutation.ts'
A = "networkMode: 'always',"
AC = 'apps/web/src/entities/auth/context.tsx'
TC = 'apps/web/src/entities/task/context.tsx'
SA = 'apps/web/src/features/auth/settings-screen.tsx'
SS = 'apps/web/src/features/auth/settings-security.tsx'
TS = 'apps/web/src/features/today/today-screen.tsx'
TD = 'apps/web/src/features/tasks/task-detail-screen.tsx'
IN = 'apps/web/src/features/insights/insights-screen.tsx'
NT = 'apps/web/src/features/tasks/new-task-screen.tsx'
NP = 'apps/web/src/features/projects/new-project-sheet.tsx'
CM = 'apps/web/src/entities/task/commands.ts'
AS = 'apps/web/src/entities/auth/server-cache.ts'
RT = 'apps/web/src/router.tsx'
QC = 'client: new QueryClient() }'
ALW = "client: new QueryClient({ defaultOptions: { mutations: { networkMode: 'always' } } }) }"
IMP = ('import { type QueryClient,', 'import { onlineManager, type QueryClient,')
M = [
 ('대조: 바꾸지 않음', []),
 ('반만: 인증 클라이언트에만', [(F, A + ' ', ''), (AC, QC, ALW)]),
 ('반만: 업무 클라이언트에만', [(F, A + ' ', ''), (TC, QC, ALW)]),
 ('같은 뜻: 두 클라이언트의 기본값으로', [(F, A + ' ', ''), (AC, QC, ALW), (TC, QC, ALW)]),
 ('반만: 생성 둘을 뺌', [(F, A, "networkMode: /createT|createP/.test(String(command)) || 'x' === String(command) ? 'online' : 'always',")]),
 ('반만: 누를 때 온라인이었으면 online', [(F, *IMP), (F, A, "networkMode: onlineManager.isOnline() ? 'online' : 'always',")]),
 ('멈춘 것을 30초마다 이어 보냄(online)', [(F, A, "networkMode: 'online', retry: 0, meta: { t: setInterval(() => void client.resumePausedMutations(), 30000) },")]),
 ('online + 온라인이 되면 이어 보냄', [(F, *IMP), (F, A + ' ', ''), (F, '  return useMutation<', '  onlineManager.subscribe((on) => { if (on) void client.resumePausedMutations(); });\n  return useMutation<')]),
 ('always + 창으로 돌아오면 다시 보냄(90초 뒤)', [(F, 'command(input) as', "command(input).catch((error) => { setTimeout(() => void command(input).catch(() => {}), 90000); throw error; }) as")]),
 ('실패하면 mutation을 idle로 되돌림', [(F, A, "networkMode: 'always', onError: () => { queueMicrotask(() => client.getMutationCache().clear()); },")]),
 ('실패를 삼킴(성공으로 끝냄)', [(F, 'command(input) as', "command(input).catch(() => undefined) as")]),
 ('낙관적 변경을 되돌리지 않음', [(CM, "await transaction.when('settled');\n    });\n  }", "await transaction.when('settled').catch(async (error) => { await deps.applyTask({ ...(tasks.get(id) as Task), ...patch, version: 1.5 } as Task); throw error; });\n    });\n  }")]),
 ('로그아웃: 실패해도 세션을 비움', [(AS, '        await transport.logout(abort.signal);\n        await clear();', '        try { await transport.logout(abort.signal); } finally { await clear(); }')]),
 ('모든 기기 로그아웃: 실패해도 세션을 비움', [(AS, '        await transport.logoutAll(abort.signal);\n        await clear();', '        try { await transport.logoutAll(abort.signal); } finally { await clear(); }')]),
 ('비밀번호 변경 시트가 오류를 감춤', [(SS, 'changePassword.isError ?', 'false ?')]),
 ('계정 삭제 시트가 오류를 감춤', [(SS, 'deleteAccount.isError ?', 'false ?')]),
 ('비밀번호 변경 시트가 실패 뒤 닫히지 않음', [(SS, 'const close = () => {\n    if (!isSubmitting) resetAndClose();\n  };\n\n  return (\n    <BottomSheet open={open}', 'const close = () => {\n    if (!isSubmitting && !changePassword.isError) resetAndClose();\n  };\n\n  return (\n    <BottomSheet open={open}')]),
 ('오늘 화면이 오류를 감춤', [(TS, 'setTaskStatus.isError ?', 'false ?')]),
 ('상세 화면이 오류를 감춤', [(TD, '{failed ?', '{false ?')]),
 ('상세 화면이 제목의 오류만 뺌', [(TD, '[renameTask, setTaskStatus,', '[setTaskStatus,')]),
 ('인사이트가 실패를 감춤', [(IN, '      setActionFailed(true);', '      setActionFailed(false);')]),
 ('새 업무 화면이 오류를 감춤', [(NT, '<FormSubmitError form={form} />', '')]),
 ('새 프로젝트 시트가 오류를 감춤', [(NP, '<FormSubmitError form={form} />', '')]),
 ('생성의 다시 시도를 뺌', [(RT, 'retryIdempotent(() => rpc.task.create.mutate(input, { signal }), { signal })', 'rpc.task.create.mutate(input, { signal })')]),
]
import sys
k, n = int(sys.argv[1]), int(sys.argv[2])
M = [m for m in M if m[0].startswith(tuple(['대조', '모든 기기 로그아웃: 실패', '오늘 화면이', '상세 화면이 오류', '상세 화면이 제목', '새 업무 화면', '새 프로젝트 시트가']))]
M = M[k::n]
root = os.getcwd(); base = os.path.dirname(root) + '/mut'; os.makedirs(base)
def one(arg):
    i, (name, edits) = arg
    d = f'{base}/{i}'
    subprocess.run(['cp', '-al', root, d], check=True)
    for path, old, new in edits:
        p = f'{d}/{path}'; src = open(p).read()
        if src.count(old) != 1: return name, None, [f'옛 문자열 {src.count(old)}개: {old}']
        os.unlink(p); open(p, 'w').write(src.replace(old, new))
    subprocess.run(['rm', '-rf', f'{d}/apps/web/src/review'], check=True)
    r = subprocess.run('timeout 100 node_modules/.bin/vitest run', shell=True, cwd=f'{d}/apps/web', capture_output=True, text=True, stdin=subprocess.DEVNULL, env={**os.environ, 'NO_COLOR': '1'})
    out = r.stdout + r.stderr
    marks = sorted({l.strip() for l in out.splitlines() if l.strip().startswith('FAIL')})
    tail = [l.strip() for l in out.splitlines() if l.strip().startswith(('Tests', 'Test Files', 'Errors'))]
    return name, r.returncode, tail + marks
alive = []
with ThreadPoolExecutor(1) as ex:
    for name, code, lines in ex.map(one, enumerate(M)):
        print('MUT', '잡음' if code else '살음' if code == 0 else '오류', '|', name, flush=True)
        for l in lines[:8]: print('MUT     ', l[:190], flush=True)
        if code == 0: alive.append(name)
print('MUT 살아남음:', alive)
