import subprocess,re
S='apps/bff/src/platform/sse-seat.ts';R='apps/bff/src/sync-events.ts'
cmd="cd apps/bff && timeout 60 bun test --timeout 3000 src/auth-abuse.test.ts src/app.test.ts src/multi-instance.test.ts -t 'SSE'"
ms=[
('슬롯이 찼을 때 lease를 놓지 않기',S,"      lease.release();\n      return { fullScope: 'global' };","      return { fullScope: 'global' };"),
('놓을 때 lease 빼기',S,"      release: () => {\n        lease.release();","      release: () => {"),
('놓을 때 슬롯 빼기',S,"        slots.release(userId, slotId).catch(() => {\n          // 임대는 만료로 회수된다\n        });",""),
('슬롯을 두 번 놓기',S,"        holdsSlot = false;\n",""),
('못 잡은 슬롯도 놓기',S,"        if (!holdsSlot) return;\n",""),
('못 잡은 슬롯도 연장',S,"if (holdsSlot) slots.renew","slots.renew"),
('연장 실패를 삼키지 않기',S,"slots.renew(userId, slotId).catch(() => {});","void slots.renew(userId, slotId);"),
('연장하지 않기',R,"      seat.renew();\n",""),
('장애면 거절',S,"    logger.warn('sse_slot_backend_error', { message: errorMessage(error) });","    logger.warn('sse_slot_backend_error', { message: errorMessage(error) });\n    lease.release();\n    return { fullScope: 'global' };"),
('범위를 바꿔 알리기',S,"return { fullScope: 'instance' }","return { fullScope: 'global' }"),
('연장마다 다른 id',S,"slots.renew(userId, slotId)","slots.renew(userId, crypto.randomUUID())"),
('강제 종료를 걸지 않기',R,"  seat.onClose(() => stream.abort());\n",""),
('끊김에서 놓지 않기',R,"  stream.onAbort(end);\n",""),
('끝에서 놓지 않기',R,"  } finally {\n    end();\n  }","  }"),
('구독을 두 번 해제',R,"    stopListening = null;\n    seat","    seat"),
('해제에서 구독 빼기',R,"    stopListening?.();\n",""),
('해제에서 자리 빼기',R,"    seat.release();\n",""),
('세션 확인 빼기',R,"      if (!(await isSessionStillLive())) break;\n",""),
('공유 상한에 다른 값',S,"slots.acquire(userId, slotId, maxPerUser)","slots.acquire(userId, slotId, maxPerUser + 1)"),
('수명 지터 빼기',R,"maxLifetimeMs - Math.floor(Math.random() * maxLifetimeMs * SSE_LIFETIME_JITTER_RATIO)","maxLifetimeMs"),
('앱이 공유 슬롯을 넘기지 않기','apps/bff/src/app.ts',"slots: deps.sseSlots,","slots: undefined,"),
]
for n,f,a,b in [('기준','package.json','','')]+ms:
    s=open(f).read()
    if a and a not in s: print('MISS',n,flush=True); continue
    if a: open(f,'w').write(s.replace(a,b,1))
    r=subprocess.run(cmd,shell=True,capture_output=True,text=True); open(f,'w').write(s)
    o=re.sub(r'\x1b\[[0-9;]*m','',r.stdout+r.stderr); fs=list(dict.fromkeys(re.findall(r'\(fail\) (.{0,110})',o)))
    print(f"[{n}] exit {r.returncode} {re.findall(r'^ *([0-9]+ (?:pass|fail))$',o,re.M)} {len(fs)} {fs[:2]}",flush=True)
    if not a and r.returncode: print(o[-5000:],flush=True)
