import subprocess,re,sys,os,shutil
from concurrent.futures import ThreadPoolExecutor
mode=sys.argv[1]; root=sys.argv[2]
S='platform/sse-seat.ts';R='sync-events.ts';A='app.ts'
ms=[
('S01 슬롯이 찼을 때 lease를 안 놓기',S,"      lease.release();\n      return { fullScope: 'global' };","      return { fullScope: 'global' };"),
('S02 놓을 때 lease 빼기',S,"      release: () => {\n        lease.release();","      release: () => {"),
('S03 놓을 때 공유 자리 빼기',S,"        slots.release(userId, slotId).catch(() => {\n          // 임대는 만료로 회수된다\n        });",""),
('S04 공유 자리를 두 번 놓기',S,"        holdsSlot = false;\n",""),
('S05 못 잡은 자리도 놓기',S,"        if (!holdsSlot) return;\n",""),
('S06 못 잡은 자리도 연장',S,"if (holdsSlot) slots.renew","slots.renew"),
('S07 연장 실패를 안 삼키기',S,"slots.renew(userId, slotId).catch(() => {});","void slots.renew(userId, slotId);"),
('S08 장애면 거절',S,"{ message: errorMessage(error) });\n","{ message: errorMessage(error) });\n    lease.release();\n    return { fullScope: 'global' };\n"),
('S09 범위 뒤바꿈(instance)',S,"return { fullScope: 'instance' }","return { fullScope: 'global' }"),
('S10 범위 뒤바꿈(global)',S,"return { fullScope: 'global' }","return { fullScope: 'instance' }"),
('S11 연장마다 다른 id',S,"slots.renew(userId, slotId)","slots.renew(userId, crypto.randomUUID())"),
('S12 놓을 때 다른 id',S,"slots.release(userId, slotId)","slots.release(userId, crypto.randomUUID())"),
('S13 공유 상한에 +1',S,"slotId, maxPerUser)","slotId, maxPerUser + 1)"),
('S14 공유 자리를 먼저 묻기',S,"  const lease = connections.tryAcquire(userId);\n","  if (slots) await slots.acquire(userId, crypto.randomUUID(), maxPerUser).catch(() => {});\n  const lease = connections.tryAcquire(userId);\n"),
('S15 장애를 안 남기기',S,"    logger.warn('sse_slot_backend_error', { message: errorMessage(error) });\n",""),
('S16 슬롯 없을 때 release 빼기',S,"{ ...lease, renew: () => {} }","{ ...lease, renew: () => {}, release: () => {} }"),
('S17 슬롯 있을 때 onClose 빼기',S,"      onClose: lease.onClose,","      onClose: () => {},"),
('S18 슬롯 없을 때 onClose 빼기',S,"{ ...lease, renew: () => {} }","{ ...lease, renew: () => {}, onClose: () => {} }"),
('S19 놓기 실패를 안 삼키기',S,".catch(() => {\n          // 임대는 만료로 회수된다\n        });",";"),
('S20 장애면 잡은 것으로 치기',S,"    logger.warn('sse_slot_backend_error'","    holdsSlot = true;\n    logger.warn('sse_slot_backend_error'"),
('S21 끝난 뒤에도 연장(놓은 뒤 표시 안 지움, 놓기는 한 번)',S,"        if (!holdsSlot) return;\n        holdsSlot = false;","        if (!holdsSlot || releasedOnce) return;\n        releasedOnce = true;"),
('R01 연장 안 하기',R,"      seat.renew();\n",""),
('R02 강제 종료 안 걸기',R,"  seat.onClose(() => stream.abort());\n",""),
('R03 끊김에서 안 놓기',R,"  stream.onAbort(end);\n",""),
('R04 끝에서 안 놓기',R,"  } finally {\n    end();\n  }","  }"),
('R05 구독 두 번 해제',R,"    stopListening = null;\n    seat","    seat"),
('R06 끝낼 때 구독 빼기',R,"    stopListening?.();\n",""),
('R07 끝낼 때 자리 빼기',R,"    seat.release();\n",""),
('R08 세션 확인 빼기',R,"      if (!(await isSessionStillLive())) break;\n",""),
('R09 지터 빼기',R,"maxLifetimeMs - Math.floor(Math.random() * maxLifetimeMs * SSE_LIFETIME_JITTER_RATIO)","maxLifetimeMs"),
('R10 지터를 늘리는 쪽으로',R,"maxLifetimeMs - Math.floor","maxLifetimeMs + Math.floor"),
('R11 핑 앞에서 연장, 세션 확인보다 먼저',R,"      if (!(await isSessionStillLive())) break;\n","      seat.renew();\n      if (!(await isSessionStillLive())) break;\n"),
('R12 핑 뒤에 세션 확인',R,"      if (!(await isSessionStillLive())) break;\n      await stream.writeSSE({ event: 'ping', data: '' }); // 프록시 idle timeout 방지\n","      await stream.writeSSE({ event: 'ping', data: '' });\n      if (!(await isSessionStillLive())) break;\n"),
('R13 핑 간격 20초',R,"SSE_PING_INTERVAL_MS = 25_000","SSE_PING_INTERVAL_MS = 20_000"),
('R14 핑 간격 30초',R,"SSE_PING_INTERVAL_MS = 25_000","SSE_PING_INTERVAL_MS = 30_000"),
('R15 상한 대기 3초',R,"SSE_LIMIT_RETRY_MS = 30_000","SSE_LIMIT_RETRY_MS = 3_000"),
('R16 접속 직후 신호 빼기',R,"""    await stream.writeSSE({
      event: SYNC_CHANGE_EVENT,
      data: '',
      retry: SSE_RECONNECT_MIN_MS + Math.floor(Math.random() * SSE_RECONNECT_SPREAD_MS),
    });
""",""),
('R17 첫 신호를 보낸 뒤에 구독',R,None,None),
('R18 변경 신호를 안 흘리기',R,"      void stream.writeSSE({ event: SYNC_CHANGE_EVENT, data: '' });\n",""),
('R19 스트림 오류를 안 남기기',R,"    logger.error('sse_stream_error', { message: errorMessage(error) });\n",""),
('R20 스트림 오류를 던지기',R,"    logger.error('sse_stream_error', { message: errorMessage(error) });\n","    logger.error('sse_stream_error', { message: errorMessage(error) });\n    throw error;\n"),
('R21 상한 로그 빼기 userId',R,"        requestId: requestIdOf(c),\n        userId,\n","        requestId: requestIdOf(c),\n"),
('R22 상한 로그 빼기 ip',R,"        ip: getClientIp(c, config),\n",""),
('R23 상한 로그 빼기 requestId',R,"        requestId: requestIdOf(c),\n",""),
('R24 상한 로그 자체 빼기',R,"logSecurityEvent(logger,","((..._: unknown[]) => {})(logger,"),
('R25 수명 지나도 핑',R,"stream.aborted || Date.now() >= closeAt","stream.aborted"),
('R26 끊긴 뒤에도 핑 차례를 돌기',R,"      if (stream.aborted || Date.now() >= closeAt) break;\n","      if (Date.now() >= closeAt) break;\n"),
('R27 수명과 무관하게 25초씩 자기',R,"Math.min(SSE_PING_INTERVAL_MS, remaining)","SSE_PING_INTERVAL_MS"),
('R28 공유 상한에 다른 설정',R,"maxPerUser: config.sseMaxConnectionsPerUser","maxPerUser: config.sseMaxConnectionsPerUser * 2"),
('R29 다른 사용자로 구독',R,"sync.subscribe(userId,","sync.subscribe('someone',"),
('R30 재접속 최소 대기 0',R,"SSE_RECONNECT_MIN_MS = 1000","SSE_RECONNECT_MIN_MS = 0"),
('R31 핑 간격이 수명을 넘어도 닫지 않기',R,"      if (remaining <= 0) break;\n",""),
('A01 앱이 공유 자리를 안 넘기기',A,"slots: deps.sseSlots,","slots: undefined,"),
('A02 앱이 다른 레지스트리를 넘기기',A,"connections: sseConnections,\n","connections: new ConnectionLimiter(deps.config.sseMaxConnectionsPerUser),\n"),
('A03 앱이 다른 로거를 넘기기',A,"      slots: deps.sseSlots,\n      logger: log,","      slots: deps.sseSlots,\n      logger: createLogger(deps.config.logFormat),"),
]
src=os.path.join(root,'src')
def mutate(f,a,b,s,n):
    if n.startswith('R17'):
        sub=s[s.index("    stopListening = subscribe("):s.index("    const closeAt =")]
        s=s.replace(sub,''); w=s.index("    while (!stream.aborted)")
        return s[:w]+sub+s[w:]
    assert a in s,(n,'MISS')
    s=s.replace(a,b,1)
    if n.startswith('S21'): s=s.replace("  let holdsSlot = false;\n","  let holdsSlot = false;\n  let releasedOnce = false;\n",1)
    return s
def one(k):
    i,(n,f,a,b)=k
    w=f'{root}-w{i}'
    if mode=='local':
        shutil.copytree(root,w,symlinks=True); d=w; files='src/tmp-abuse.test.ts'; env=dict(os.environ,HANDLER='#bff/sync-events')
    else:
        d=root+f'/.w{i}'; os.makedirs(d); subprocess.run(['cp','-r',root+'/package.json',root+'/tsconfig.json',src,d],check=True); os.symlink(root+'/node_modules',d+'/node_modules')
        files='src/auth-abuse.test.ts src/app.test.ts src/multi-instance.test.ts'; env=dict(os.environ)
    p=os.path.join(d,'src',f)
    if f==A and mode=='local': shutil.rmtree(d); return f'[{n}] CI only'
    if n!='기준':
        s=open(p).read(); open(p,'w').write(mutate(f,a,b,s,n))
    try:
        r=subprocess.run(f"cd {d} && timeout 60 bun test --timeout 4000 {files} -t '"+('SSE 동시' if mode=='local' else 'SSE')+"'",shell=True,capture_output=True,text=True,env=env)
    finally: shutil.rmtree(d)
    o=re.sub(r'\x1b\[[0-9;]*m','',r.stdout+r.stderr); fs=list(dict.fromkeys(re.findall(r'\(fail\) (.{0,140})',o)))
    c=re.findall(r'^ *([0-9]+ (?:pass|fail))$',o,re.M)
    return f"{'잡음  ' if r.returncode else '살아남음'} [{n}] {c} {len(fs)}: {fs[0].split(' > ')[-1] if fs else ''}"+(o[-3000:] if n=='기준' and r.returncode else '')
todo=[('기준',S,'','')]+(ms[int(sys.argv[3])::int(sys.argv[4])] if len(sys.argv)>4 else ms)
with ThreadPoolExecutor(4) as ex:
    for l in ex.map(one,enumerate(todo)): print(l,flush=True)
