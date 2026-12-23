import subprocess, shutil, os, sys
from concurrent.futures import ThreadPoolExecutor
P='apps/bff/src/platform/'; I='apps/bff/src/trpc/init.ts'; S=P+'bounded-semaphore.ts'; U=P+'user-turns.ts'
T='src/platform/bounded-semaphore.test.ts src/platform/user-turns.test.ts src/user-read-turns.test.ts src/modules/auth/password-limit.test.ts'
W=' src/platform/db/user-write-turns.test.ts'
CAUSE='signal?.aborted && result.error.cause === signal.reason'
RUN="return type === 'query' ? readTurns.run(userId, proceed, signal) : proceed();"
LATE='    if (signal?.aborted) return Promise.reject(signal.reason);\n'
DROP='this.waiters.splice(this.waiters.indexOf(waiter), 1);'
GRANT='          stopWaiting();\n          resolve();'
GIVE='      const giveUp = (reason: unknown) => {\n        stopWaiting();'
ms=[
('기준',U,'signal','signal'),
('[개발] 신호를 넘기지 않음',I,'proceed, signal)','proceed)'),
('[개발] 499로 바꾸지 않음',I,CAUSE,'false'),
('[개발] 상한 타이머를 끄지 않음(취소)',S,GIVE,GIVE.replace('stopWaiting();','signal?.removeEventListener("abort", leave);')),
('[개발] 차례 받은 뒤 취소를 들음',S,GRANT,GRANT.replace('stopWaiting();','clearTimeout(timer);')),
('[개발] 끊긴 뒤의 오류를 모두 499로',I,CAUSE,'signal?.aborted'),
('까닭만 견줌(aborted를 안 봄)',I,CAUSE,'result.error.cause === signal?.reason'),
('AbortError 이름으로 견줌',I,CAUSE,"signal?.aborted && result.error.cause?.name === 'AbortError'"),
('뒤에 선 것까지 모두 뺌',S,DROP,'this.waiters.splice(this.waiters.indexOf(waiter));'),
('줄의 자리만 비우고 자리 수도 줄임',S,DROP,DROP+' this.active -= 1;'),
('이미 끊긴 것도 자리를 잡고 거절',S,LATE,'    if (signal?.aborted) { this.active += 1; return Promise.reject(signal.reason); }\n'),
('이미 끊긴 것을 성공으로 넘김',S,LATE,'    if (signal?.aborted) return Promise.resolve();\n'),
('까닭 대신 새 오류로 끝냄',S,'giveUp(signal?.reason)',"giveUp(new Error('aborted'))"),
('끊긴 것을 다음 틱에 뺌',S,'const leave = () => giveUp(signal?.reason);','const leave = () => setTimeout(() => giveUp(signal?.reason), 0);'),
('떠날 때 사용자 줄을 지움',U,'turn.activeCount === 0','(turn.activeCount === 0 || signal?.aborted)'),
('사용자 줄을 지우지 않음',U,'turns.delete(userId);','void 0;'),
('499 대신 408',I,"'CLIENT_CLOSED_REQUEST'","'TIMEOUT'"),
('차례 받은 뒤 시작 직전에 끊긴 것을 빼되 자리를 흘림',S,'    await this.acquire(signal);\n','    await this.acquire(signal);\n    signal?.throwIfAborted();\n'),
]
root=os.getcwd()
def one(a):
    i,(n,p,x,y)=a
    d=f'/tmp/w{i}'; subprocess.run(['cp','-a',root,d],check=True)
    s=open(f'{d}/{p}').read()
    if x not in s: return f'NOTFOUND {n}'
    open(f'{d}/{p}','w').write(s.replace(x,y,1))
    t=T+' src/zz302.test.ts' if n=='기준' else T
    r=subprocess.run(f'cd {d}/apps/bff && timeout 100 bun test {t} 2>&1',shell=True,capture_output=True,text=True)
    f=sorted({l.split('>')[-1].strip()[:55] for l in r.stdout.splitlines() if l.startswith('(fail)')})
    ok=[l.strip() for l in r.stdout.splitlines() if l.strip().endswith((' pass',' fail'))]
    shutil.rmtree(d)
    return f"{'CAUGHT  ' if r.returncode else 'SURVIVED'} {n} | {ok} | {' ## '.join(f)}"
with ThreadPoolExecutor(4) as ex:
    for l in ex.map(one,enumerate(ms)): print(l,flush=True)
s=open(I).read(); open(I,'w').write(s.replace(RUN,"return readTurns.run(type === 'query' ? userId : `${userId}:w`, proceed, signal);"))
r=subprocess.run(f'cd apps/bff && timeout 100 bun test {W} 2>&1',shell=True,capture_output=True,text=True); open(I,'w').write(s)
print('CAUGHT' if r.returncode else 'SURVIVED','[개발] 쓰기에도 신호(PG)',[l for l in r.stdout.splitlines() if l.startswith('(fail)')])
