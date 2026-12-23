import subprocess
P = 'apps/bff/src/platform/'; I = 'apps/bff/src/trpc/init.ts'; S = P + 'bounded-semaphore.ts'; U = P + 'user-turns.ts'
cmd = 'cd apps/bff && timeout 150 bun test src/platform/bounded-semaphore.test.ts src/platform/user-turns.test.ts src/user-read-turns.test.ts src/platform/db/user-write-turns.test.ts src/modules/auth/password-limit.test.ts 2>&1'
RUN = "return type === 'query' ? readTurns.run(userId, proceed, signal) : proceed();"
LATE = '    if (signal?.aborted) return Promise.reject(signal.reason);\n'
FREE = '    if (this.active < this.options.concurrency && this.waiters.length === 0) {\n      this.active += 1;\n      return Promise.resolve();\n    }\n'
DROP = 'this.waiters.splice(this.waiters.indexOf(waiter), 1);'
GIVE = '      const giveUp = (reason: unknown) => {\n        stopWaiting();'
GRANT = '          stopWaiting();\n          resolve();'
LEAVE = 'const leave = () => giveUp(signal?.reason);'
CAUSE = 'signal?.aborted && result.error.cause === signal.reason'
ms = [
('기준(그대로)', U, 'signal', 'signal'),
('조회가 신호를 넘기지 않음', I, 'proceed, signal)', 'proceed)'),
('499로 바꾸지 않음', I, CAUSE, 'false'),
('끊긴 뒤의 오류를 모두 499로', I, CAUSE, 'signal?.aborted'),
('줄이 신호를 넘기지 않음', U, 'turn.run(work, signal)', 'turn.run(work)'),
('떠난 것을 SERVER_BUSY로', U, 'if (error instanceof SemaphoreRejectedError)', 'if (error instanceof SemaphoreRejectedError || signal?.aborted)'),
('취소된 뒤에 와도 시작', S, LATE, ''),
('취소된 뒤에 온 것을 자리가 없을 때만 봄', S, LATE + FREE, FREE + LATE),
('취소돼도 줄에 남음', S, '        ' + DROP + '\n', ''),
('줄의 맨 앞을 뺌', S, DROP, 'this.waiters.shift();'),
('줄의 맨 뒤를 뺌', S, DROP, 'this.waiters.pop();'),
('줄에서 빠지기만 하고 끝내지 않음', S, '        reject(reason);\n', ''),
('취소된 뒤 상한 타이머를 끄지 않음', S, GIVE, GIVE.replace('stopWaiting();', 'signal?.removeEventListener("abort", leave);')),
('상한으로 빠진 뒤 취소를 계속 들음', S, GIVE, GIVE.replace('stopWaiting();', 'clearTimeout(timer);')),
('차례를 받은 뒤 취소를 계속 들음', S, GRANT, GRANT.replace('stopWaiting();', 'clearTimeout(timer);')),
('차례를 받은 뒤 상한 타이머를 끄지 않음', S, GRANT, GRANT.replace('stopWaiting();', 'signal?.removeEventListener("abort", leave);')),
('취소를 듣지 않음', S, "      signal?.addEventListener('abort', leave, { once: true });\n", ''),
('떠나면서 자리를 돌려줌', S, LEAVE, 'const leave = () => { giveUp(signal?.reason); this.release(); };'),
('떠난 까닭을 상한 초과로 알림', S, LEAVE, "const leave = () => giveUp(new SemaphoreRejectedError('wait_timeout'));"),
('자리를 받은 직후 끊기면 자리를 쥔 채 던짐', S, '    await this.acquire(signal);\n', '    await this.acquire(signal);\n    signal?.throwIfAborted();\n'),
('떠난 조회가 사용자 줄을 지움', U, 'turn.activeCount === 0)', '(turn.activeCount === 0 || signal?.aborted))'),
('AbortError면 모두 499로', I, CAUSE, "signal?.aborted && result.error.cause?.name === 'AbortError'"),
('쓰기도 조회 줄에 세우고 신호를 넘김', I, RUN, 'return readTurns.run(userId, proceed, signal);'),
('쓰기를 자기 줄에 세우고 신호를 넘김', I, RUN, "return readTurns.run(type === 'query' ? userId : `${userId}:w`, proceed, signal);"),
('끊긴 쓰기는 기다리지 않고 끝냄', I, RUN, "if (type === 'query') return readTurns.run(userId, proceed, signal);\n  return Promise.race([proceed(), new Promise<never>((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason)))]);"),
('모든 요청이 끊기면 기다리지 않고 끝남', I, '  const result = await next();', "  const result = await Promise.race([next(), new Promise<never>((_, reject) => signal?.addEventListener('abort', () => reject(new TRPCError({ code: 'CLIENT_CLOSED_REQUEST', cause: signal.reason }))))]);"),
]
for n, p, a, b in ms:
    s = open(p).read()
    if a not in s:
        print('NOTFOUND', n, flush=True); continue
    open(p, 'w').write(s.replace(a, b, 1))
    r = subprocess.run(cmd, shell=True, capture_output=True, text=True)
    open(p, 'w').write(s)
    f = sorted({l.split('>')[-1].strip()[:60] for l in r.stdout.splitlines() if l.startswith('(fail)')})
    ok = [l.strip() for l in r.stdout.splitlines() if l.strip().endswith(' pass')]
    print('CAUGHT  ' if r.returncode else 'SURVIVED', n, '|', ok, len(f), '|', ' ## '.join(f), flush=True)
