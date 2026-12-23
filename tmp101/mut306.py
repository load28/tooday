import sys; sys.path.insert(0,'tmp101')
import mut305
R=mut305.R
M=[
('더 이른 스냅샷을 무시','sync-cursor.ts',"cursor = Math.min(cursor ?? seq, seq);","cursor ??= seq;"),
('늦은 스냅샷으로 나아감','sync-cursor.ts',"cursor = Math.min(cursor ?? seq, seq);","cursor = seq;"),
('물러난 것을 안 알림','sync-cursor.ts',"return rewinds;","return false;"),
('같은 자리도 물러남으로 봄','sync-cursor.ts',"seq < cursor;","seq <= cursor;"),
('당기는 사이의 스냅샷 무시','sync-cursor.ts',"cursor = Math.min(reached, earliestInstalled);","cursor = reached;"),
('덜 간 것을 안 알림','sync-cursor.ts',"return cursor === reached;","return true;"),
('앞의 스냅샷을 기억','sync-cursor.ts',"      earliestInstalled = Number.POSITIVE_INFINITY;\n      const","      const"),
('덜 갔는데 안 이어 감','server-cache.ts',"hasMore: hasMore || !caughtUp","hasMore: hasMore && caughtUp"),
('물러난 뒤 안 당김','server-cache.ts',"    if (rewinds) feed.catchUp();\n",""),
('범위를 받을 때마다 당김','server-cache.ts',"if (rewinds) feed.catchUp()","feed.catchUp()"),
('서버 렌더도 당김','change-feed.ts',"if (unsubscribe) pullOrRetry();","pullOrRetry();"),
('따라잡기 실패를 버림','change-feed.ts',"if (unsubscribe) pullOrRetry();","if (unsubscribe) void pull().catch(() => {});"),
('다시 맞춘 뒤 가장 늦은 커서','server-cache.ts',"return Math.min(...snapshots","return Math.max(...snapshots"),
('실패하면 집계를 안 고침','change-feed.ts',".finally(onPulled)",".then(onPulled)"),
('다시 한 줄로','server-cache.ts',"    const snapshot = await transport.snapshot(scope, abort.signal);","    const turn = line; let end = () => {}; line = new Promise((r) => { end = () => r(undefined); }); await turn;\n    const snapshot = await transport.snapshot(scope, abort.signal).finally(end);"),
('델타 적용 전에 나아감','server-cache.ts',"      await applyTaskChanges(delta.tasks);\n","      void Promise.resolve().then(() => applyTaskChanges(delta.tasks));\n"),
]
k=int(sys.argv[1])
if k==0: mut305.run('기준')
for n,p,a,b in M[k::2]:
    s=open(R+p).read(); assert s.count(a)==1,(n,s.count(a))
    t=s.replace(a,b)
    if n=='다시 한 줄로': t=t.replace("  let pendingActions = 0;","  let pendingActions = 0;\n  let line: Promise<unknown> = Promise.resolve();",1)
    open(R+p,'w').write(t); mut305.run(n); open(R+p,'w').write(s)
