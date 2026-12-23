import subprocess,sys
D='apps/web/src/entities/task/'; P='apps/bff/src/platform/'; I='apps/web/src/features/insights/'
S={
'A':('cd apps/web && timeout 100 bunx --no-install vitest run src/entities/task 2>&1',[
 ('기준(그대로)',D+'open-collection.ts','error','error'),
 ('실패해도 다시 읽지 않음',D+'open-collection.ts',"collection.status === 'error' ? collection.reload() : collection.preload()",'collection.preload()'),
 ('늘 다시 읽음',D+'open-collection.ts',"collection.status === 'error' ? collection.reload() : collection.preload()","collection.status === 'ready' || collection.status === 'error' ? collection.reload() : collection.preload()"),
 ('저장만 옛 방식',D+'server-cache.ts',"        await openCollection(projects);\n      } catch","        await projects.preload();\n      } catch"),
 ('프로젝트 원본만 옛 방식',D+'server-cache.ts',"    await openCollection(projects);\n    await openCollection(projectView());","    await openCollection(projectView());"),
 ('프로젝트 화면만 옛 방식',D+'server-cache.ts',"await openCollection(projectView());","await projectView().preload();"),
 ('업무 범위만 옛 방식',D+'server-cache.ts',"openCollection(taskView(scope))","taskView(scope).preload()"),
 ('집계가 기다리는 프로젝트만 옛 방식',D+'server-cache.ts',"untilCursor: () => openCollection(projects)","untilCursor: () => projects.preload()"),
 ('집계 원본만 옛 방식',D+'summaries.ts',"await openCollection(rows);","await rows.preload();"),
 ('집계 화면만 옛 방식',D+'summaries.ts',"await openCollection(view());","await view().preload();"),
 ('집계 원본을 먼저 열지 않음',D+'summaries.ts',"      await openCollection(rows);\n",""),
 ('붙일 때 남은 행을 바꾸지 않음',D+'synced-rows.ts',"target.begin({ snapshot: true });","target.begin();"),
]),
'E':('cd apps/web && timeout 100 bunx --no-install vitest run src/entities/task 2>&1',[
 ('기준(그대로)',D+'summaries.ts','setQueryData','setQueryData'),
 ('initialData로 되돌림',D+'summaries.ts',"        queryClient,\n        queryFn","        queryClient,\n        initialData: initial,\n        queryFn"),
 ('서버의 값을 버림',D+'summaries.ts',"  if (initial) queryClient.setQueryData(queryKey, initial);\n",""),
 ('받자마자 오래됨',D+'summaries.ts',"queryClient.setQueryData(queryKey, initial);","{ queryClient.setQueryData(queryKey, initial); void queryClient.invalidateQueries({ queryKey }); }"),
]),
'D':('cd apps/web && timeout 100 bunx --no-install vitest run src/entities/task 2>&1',[
 ('기준(그대로)',D+'summaries.ts','queryKey','queryKey'),
 ('원본보다 먼저 비움',D+'server-cache.ts',"      await db.cleanup();\n      scopes.clear();\n      aggregates.clear();","      aggregates.clear();\n      await db.cleanup();\n      scopes.clear();"),
]),
'B':('cd apps/bff && timeout 100 bun test src/platform/bounded-semaphore.test.ts src/platform/user-turns.test.ts src/user-read-turns.test.ts src/platform/db/user-write-turns.test.ts src/modules/auth/password-limit.test.ts 2>&1',[
 ('기준(그대로)',P+'user-turns.ts','signal','signal'),
 ('조회가 신호를 넘기지 않음','apps/bff/src/trpc/init.ts',"proceed, signal)","proceed)"),
 ('499로 바꾸지 않음','apps/bff/src/trpc/init.ts',"signal?.aborted && result.error.cause === signal.reason","false"),
 ('줄이 신호를 넘기지 않음',P+'user-turns.ts',"turn.run(work, signal)","turn.run(work)"),
 ('취소된 뒤에 와도 시작',P+'bounded-semaphore.ts',"    if (signal?.aborted) return Promise.reject(signal.reason);\n",""),
 ('취소돼도 줄에 남음',P+'bounded-semaphore.ts',"        this.waiters.splice(this.waiters.indexOf(waiter), 1);\n",""),
 ('취소된 뒤 상한 타이머를 끄지 않음',P+'bounded-semaphore.ts',"      const giveUp = (reason: unknown) => {\n        stopWaiting();","      const giveUp = (reason: unknown) => {"),
 ('차례를 받은 뒤 취소를 계속 들음',P+'bounded-semaphore.ts',"        signal?.removeEventListener('abort', leave);\n",""),
 ('차례를 받은 뒤 상한 타이머를 끄지 않음',P+'bounded-semaphore.ts',"          stopWaiting();\n          resolve();","          signal?.removeEventListener('abort', leave);\n          resolve();"),
 ('끊긴 뒤의 오류를 모두 499로','apps/bff/src/trpc/init.ts',"signal?.aborted && result.error.cause === signal.reason","signal?.aborted"),
 ('이미 끊긴 것을 자리가 없을 때만 확인',P+'bounded-semaphore.ts',"    if (signal?.aborted) return Promise.reject(signal.reason);\n    if (this.active < this.options.concurrency && this.waiters.length === 0) {\n      this.active += 1;\n      return Promise.resolve();\n    }\n","    if (this.active < this.options.concurrency && this.waiters.length === 0) {\n      this.active += 1;\n      return Promise.resolve();\n    }\n    if (signal?.aborted) return Promise.reject(signal.reason);\n"),
 ('취소를 듣지 않음',P+'bounded-semaphore.ts',"      signal?.addEventListener('abort', leave, { once: true });\n",""),
]),
}
cmd,ms=S[sys.argv[1]]
for n,p,a,b in ms:
    s=open(p).read()
    if a not in s: print('NOTFOUND',n,flush=True); continue
    open(p,'w').write(s.replace(a,b,1))
    r=subprocess.run(cmd,shell=True,capture_output=True,text=True); open(p,'w').write(s)
    f=[l.strip()[:170] for l in r.stdout.splitlines() if 'FAIL' in l and '>' in l or l.startswith('(fail)')]
    print('CAUGHT' if r.returncode else 'SURVIVED',n,'|',len(f),'|',' ## '.join(x.split('>')[-1].strip() for x in f[:3]),flush=True)
