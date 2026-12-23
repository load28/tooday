import os, subprocess
from concurrent.futures import ThreadPoolExecutor
F = 'apps/web/src/shared/command-mutation.ts'
SA = 'apps/web/src/features/auth/settings-screen.tsx'
SS = 'apps/web/src/features/auth/settings-security.tsx'
TD='apps/web/src/features/today/today-screen.tsx'
DT='apps/web/src/features/tasks/task-detail-screen.tsx'
NT='apps/web/src/features/tasks/new-task-screen.tsx'
NP='apps/web/src/features/projects/new-project-sheet.tsx'
SC='apps/web/src/entities/auth/server-cache.ts'
A = "networkMode: 'always',"
M = [
 ('고치기 전 코드', [(F, A + ' ', '')]),
 ("'online'을 적음", [(F, A, "networkMode: 'online',")]),
 ("'offlineFirst'", [(F, A, "networkMode: 'offlineFirst',")]),
 ('입력이 없는 명령은 그대로', [(F, A, "networkMode: command.length > 0 ? 'always' : 'online',")]),
 ('입력이 있는 명령은 그대로', [(F, A, "networkMode: command.length > 0 ? 'online' : 'always',")]),
 ('offlineFirst와 다시 시도 한 번(바로)', [(F, A, "networkMode: 'offlineFirst', retry: 1, retryDelay: 0,")]),
 ('offlineFirst와 다시 시도 한 번(기본 간격)', [(F, A, "networkMode: 'offlineFirst', retry: 1,")]),
 ('always와 다시 시도 한 번(바로)', [(F, A, "networkMode: 'always', retry: 1, retryDelay: 0,")]),
 ('always와 다시 시도 한 번(기본 간격)', [(F, A, "networkMode: 'always', retry: 1,")]),
 ('보내지 않고 실패로 끝냄', [(F, 'import { type QueryClient,', 'import { onlineManager, type QueryClient,'), (F, 'command(input) as', "(onlineManager.isOnline() ? command(input) : Promise.reject(new Error('offline'))) as")]),
 ('실패한 뒤 온라인이 되면 이어 보냄', [(F, 'import { type QueryClient,', 'import { onlineManager, type QueryClient,'), (F, 'command(input) as', "command(input).catch((error) => { const off = onlineManager.subscribe((online) => { if (online) { off(); void command(input); } }); throw error; }) as")]),
 ('실패하고 5초 뒤 저절로 다시 보냄', [(F, 'command(input) as', "command(input).catch((error) => { setTimeout(() => void command(input).catch(() => {}), 5000); throw error; }) as")]),
 ('로그아웃 시트가 오류를 보이지 않음', [(SA, 'logout.isError ?', 'false ?')]),
 ('로그아웃 시트가 실패한 뒤에도 잠김', [(SA, 'disabled={logout.isPending}', 'disabled={!logout.isIdle}')]),
 ('모든 기기 로그아웃 시트가 오류를 보이지 않음', [(SS, 'logoutAll.isError ?', 'false ?')]),
 ('모든 기기 로그아웃 시트가 실패한 뒤에도 잠김', [(SS, 'disabled={logoutAll.isPending}', 'disabled={!logoutAll.isIdle}')]),
 ('오늘: 오류 감춤', [(TD, 'setTaskStatus.isError ?', 'false ?')]),
 ('상세: 오류 감춤', [(DT, '{failed ?', '{false ?')]),
 ('상세: renameTask만 오류 감춤', [(DT, '[renameTask, setTaskStatus, moveTaskToProject, rescheduleTask, deleteTask]', '[setTaskStatus, moveTaskToProject, rescheduleTask, deleteTask]')]),
 ('상세: setTaskStatus만 오류 감춤', [(DT, '[renameTask, setTaskStatus, moveTaskToProject, rescheduleTask, deleteTask]', '[renameTask, moveTaskToProject, rescheduleTask, deleteTask]')]),
 ('상세: moveTaskToProject만 오류 감춤', [(DT, '[renameTask, setTaskStatus, moveTaskToProject, rescheduleTask, deleteTask]', '[renameTask, setTaskStatus, rescheduleTask, deleteTask]')]),
 ('상세: rescheduleTask만 오류 감춤', [(DT, '[renameTask, setTaskStatus, moveTaskToProject, rescheduleTask, deleteTask]', '[renameTask, setTaskStatus, moveTaskToProject, deleteTask]')]),
 ('상세: deleteTask만 오류 감춤', [(DT, '[renameTask, setTaskStatus, moveTaskToProject, rescheduleTask, deleteTask]', '[renameTask, setTaskStatus, moveTaskToProject, rescheduleTask]')]),
 ('새 태스크: 오류 감춤', [(NT, 'return formError(t.common.error.unexpected);', 'return undefined;')]),
 ('새 프로젝트: 오류 감춤', [(NP, 'return formError(t.common.error.unexpected);', 'return undefined;')]),
 ('새 태스크: 문구 자리 없앰', [(NT, '<FormSubmitError form={form} />', '')]),
 ('새 프로젝트: 문구 자리 없앰', [(NP, '<FormSubmitError form={form} />', '')]),
 ('logout: 실패해도 세션을 비움', [(SC, 'await transport.logout(abort.signal);', 'try { await transport.logout(abort.signal); } catch (error) { await clear(); throw error; }')]),
 ('changePassword: 실패해도 세션을 비움', [(SC, 'await transport.changePassword(input, abort.signal);', 'try { await transport.changePassword(input, abort.signal); } catch (error) { await clear(); throw error; }')]),
 ('logoutAll: 실패해도 세션을 비움', [(SC, 'await transport.logoutAll(abort.signal);', 'try { await transport.logoutAll(abort.signal); } catch (error) { await clear(); throw error; }')]),
 ('deleteAccount: 실패해도 세션을 비움', [(SC, 'await transport.deleteAccount(input, abort.signal);', 'try { await transport.deleteAccount(input, abort.signal); } catch (error) { await clear(); throw error; }')]),
 ('login: 실패하면 세션을 비움', [(SC, 'login: (input: LoginRequest) => authenticate((signal) => transport.login(input, signal)),', 'login: async (input: LoginRequest) => { try { return await authenticate((signal) => transport.login(input, signal)); } catch (error) { await clear(); throw error; } },')]),
 ('signup: 실패하면 세션을 비움', [(SC, 'signup: (input: SignupRequest) => authenticate((signal) => transport.signup(input, signal)),', 'signup: async (input: SignupRequest) => { try { return await authenticate((signal) => transport.signup(input, signal)); } catch (error) { await clear(); throw error; } },')]),
 ('logoutAll: 실패하면 사용자 데이터만 비움', [(SC, 'await transport.logoutAll(abort.signal);', 'try { await transport.logoutAll(abort.signal); } catch (error) { await transport.clearUserData(); throw error; }')]),
]
TESTS = 'src/entities/auth/context.test.tsx src/entities/task/context.test.tsx src/features/auth/settings-screen.test.tsx src/app/task-screens-offline.test.tsx'
K, N = int(os.environ['SHARD']), 3
root = os.getcwd(); base = os.path.dirname(root) + '/mut'; os.makedirs(base)
def one(arg):
    i, (name, edits) = arg
    d = f'{base}/{i}'
    subprocess.run(['cp', '-al', root, d], check=True)
    for path, old, new in edits:
        p = f'{d}/{path}'; src = open(p).read()
        if src.count(old) != 1: return name, None, [f'옛 문자열 {src.count(old)}개: {old}']
        os.unlink(p); open(p, 'w').write(src.replace(old, new))
    r = subprocess.run(f'node_modules/.bin/vitest run --reporter=verbose {TESTS}', shell=True, cwd=f'{d}/apps/web', capture_output=True, text=True, stdin=subprocess.DEVNULL, timeout=300, env={**os.environ, 'NO_COLOR': '1'})
    out = r.stdout + r.stderr
    marks = [l.strip() for l in out.splitlines() if l.strip().startswith(('×', '✗'))]
    tail = [l.strip() for l in out.splitlines() if l.strip().startswith(('Tests', 'Test Files'))]
    return name, r.returncode, tail + marks
alive = []
with ThreadPoolExecutor(3) as ex:
    for name, code, lines in ex.map(one, [(i, m) for i, m in enumerate(M) if i % N == K]):
        print('잡음' if code else '살음' if code == 0 else '오류', '|', name, flush=True)
        for l in lines: print('    ', l[:170], flush=True)
        if not code: alive.append(name)
print('살아남음:', alive)
