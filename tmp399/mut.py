import subprocess, sys
C='apps/bff/src/platform/connection-limiter.ts';S='apps/bff/src/sync-events.ts';T='apps/bff/src/platform/sse-seat.ts';L='apps/bff/src/platform/config/limits.ts';I='apps/bff/src/index.ts'
FULL="connections.isFull ? { podIsFull: true } : { fullScope: 'instance' }"
M=[
('고치지 않음 1',C,'',''),('고치지 않음 2',C,'',''),('고치지 않음 3',C,'',''),('고치지 않음 4',C,'',''),('고치지 않음 5',C,'',''),
('Pod 상한을 안 봄',C,'this.isFull || ',''),
('하나 더 받음',C,'this.openCount >= this.limits.sseMaxConnections','this.openCount > this.limits.sseMaxConnections'),
('자리를 놓아도 안 뺌',C,'      this.openCount -= 1;\n',''),
('안 셈',C,'    this.openCount += 1;\n',''),
('두 번 놓으면 두 번 뺌',C,'      if (released) return;\n',''),
('사용자 상한을 안 봄',C,'this.isFull || this.count(key) >= this.limits.sseMaxConnectionsPerUser','this.isFull'),
('이어받기 전에 가득 참을 봄',C,'    const previous = this','    if (this.isFull) return null;\n    const previous = this'),
('가득 차도 사용자 상한의 답',T,FULL,"{ fullScope: 'instance' }"),
('사용자 상한도 가득 참의 답',T,FULL,"{ podIsFull: true }"),
('공유 자리를 못 잡아도 Pod 자리를 안 놓음',T,"      lease.release();\n      return { fullScope: 'global' };","      return { fullScope: 'global' };"),
('떠날 때 Pod 자리를 안 놓음',T,"        lease.release();\n        if (hasLeft) return;","        if (hasLeft) return;"),
('변경 신호를 안 보냄',S,"event: SYNC_CHANGE_EVENT, data: '', retry }","event: 'full', data: '', retry }"),
('모두 같은 때에 다시 옴',S,'Math.floor(Math.random() * SSE_POLL_SPREAD_MS)','Math.floor(0 * SSE_POLL_SPREAD_MS)'),
('5초마다 다시 옴',S,'const SSE_POLL_MIN_MS = 30_000','const SSE_POLL_MIN_MS = 5_000'),
('90초까지 벌림',S,'const SSE_POLL_SPREAD_MS = 25_000','const SSE_POLL_SPREAD_MS = 60_000'),
('로그를 안 남김',S,"      warnThrottled('sse_capacity_reached', { maxConnections: config.sseMaxConnections });\n",'      void warnThrottled;\n'),
('로그를 매번 남김',S,"warnThrottled('sse_capacity_reached', {","logger.warn('sse_capacity_reached', { suppressed: 0,"),
('설정을 안 읽음',L,"readInteger(env, 'BFF_SSE_MAX_CONNECTIONS', {","readInteger({}, 'BFF_SSE_MAX_CONNECTIONS', {"),
('기본값을 오만으로',L,'DEFAULT_SSE_MAX_CONNECTIONS = 10_000','DEFAULT_SSE_MAX_CONNECTIONS = 50_000'),
('index가 다른 상한을 넘김',I,'new ConnectionLimiter(config)','new ConnectionLimiter({ ...config, sseMaxConnections: 1_000_000 })'),
]
if __name__ == '__main__':
    k,n=map(int,sys.argv[1].split('/'))
    for i,(name,f,a,b) in enumerate(M):
        if i%n!=k: continue
        src=open(f).read()
        if a and src.count(a)!=1: print(f'M|못 찾음 {src.count(a)}: {name}',flush=True); continue
        open(f,'w').write(src.replace(a,b) if a else src)
        ts=subprocess.run('tsc --noEmit -p .',shell=True,cwd='apps/bff',capture_output=True,text=True)
        r=subprocess.run('timeout -k 5 200 bun test src/auth-abuse.test.ts src/multi-instance.test.ts src/sse-shutdown.test.ts src/index.test.ts src/platform/connection-limiter.test.ts src/platform/sse-seat.test.ts src/platform/config.test.ts src/platform/env.test.ts',shell=True,cwd='apps/bff',capture_output=True,text=True,errors='replace')
        open(f,'w').write(src)
        bad=sorted({l.strip()[7:150] for l in (r.stdout+r.stderr).splitlines() if '(fail)' in l})
        print(f"M|{'잡음' if bad else '살아남음' if r.returncode==0 else '끝나지 않음 '+str(r.returncode)}: {name} | 타입 {'통과' if ts.returncode==0 else '오류'} | {len(bad)} | {' // '.join(bad[:4])}",flush=True)
