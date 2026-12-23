import subprocess
E='apps/web/src/entities/task/'; F=E+'aggregate-retry.ts'; S=E+'summaries.ts'; I=E+'insights.ts'; C=E+'change-feed.ts'; V=E+'server-cache.ts'
D='client.getQueryData(queryKey) !== undefined'; DL='fullJitterDelayMs(failures, RETRY_BACKOFF)'
SR='...retryRefetch(queryClient, queryKey),'
M=[
 ('다시 읽지 않음(옛 동작)',F,D,'false'),
 ('처음 읽기도 다시 읽음',F,D,'true'),
 ('세 번만',F,'retry: () => '+D,'retry: (n: number) => n < 3 && '+D),
 ('쉬지 않고 다시 읽음',F,DL,'0'),
 ('간격이 늘지 않음',F,'fullJitterDelayMs(failures,','fullJitterDelayMs(0,'),
 ('무작위가 없음',F,DL,'Math.min(RETRY_BACKOFF.capMs, RETRY_BACKOFF.baseMs * 2 ** failures)'),
 ('상한이 없음',F,DL,'fullJitterDelayMs(failures, { ...RETRY_BACKOFF, capMs: Number.POSITIVE_INFINITY })'),
 ('횟수가 하나 어긋남',F,'fullJitterDelayMs(failures,','fullJitterDelayMs(failures + 1,'),
 ('retryDelay를 빠뜨림(라이브러리 기본 간격)',F,'    retryDelay: (failures: number) => '+DL+',\n',''),
 ('프로젝트 집계만 빠뜨림',S,SR,'retry: false,'),
 ('인사이트만 빠뜨림',I,SR,'retry: false,'),
 ('프로젝트 집계가 늘 다시 읽음',S,SR,SR+' retry: true,'),
 ('인사이트가 늘 다시 읽음',I,SR,SR+' retry: true,'),
 ('인사이트가 다른 열쇠를 봄',I,'retryRefetch(queryClient, queryKey)','retryRefetch(queryClient, rootKey)'),
 ('프로젝트 집계가 다른 열쇠를 봄',S,'retryRefetch(queryClient, queryKey)',"retryRefetch(queryClient, ['project-summaries'])"),
 ('프로젝트 집계가 오프라인에도 다시 읽음',S,'defaultOptions: { queries: { ',"defaultOptions: { queries: { networkMode: 'always', "),
 ('인사이트가 오프라인에도 다시 읽음',I,'defaultOptions: { queries: { ',"defaultOptions: { queries: { networkMode: 'always', "),
 ('프로젝트 집계 조회가 정리되지 않음',S,"query: (q) => q.from({ summary: rows }),\n          gcTime,","query: (q) => q.from({ summary: rows }),\n          gcTime: 60 * 60_000,"),
 ('캐시 정리가 인사이트를 비우지 않음',V,'      insights.clear();\n',''),
 ('캐시 정리가 끊지도 비우지도 않음',V,'      abort.abort();\n      feed.disconnect();\n      await db.cleanup();\n      scopes.clear();\n      summaries.clear();\n      insights.clear();\n','      feed.disconnect();\n'),
]
T='node_modules/.bin/vitest run src/entities/task/aggregate-retry.test.ts src/entities/task/change-feed.test.ts src/features/insights/insights-screen.test.tsx'
c=0
for name,p,a,b in M:
    s=open(p).read(); assert s.count(a)==1,(name,s.count(a))
    open(p,'w').write(s.replace(a,b))
    r=subprocess.run(T,shell=True,cwd='apps/web',capture_output=True,text=True)
    open(p,'w').write(s)
    f=[l.strip()[:80] for l in r.stdout.splitlines() if l.strip().startswith('×')]
    c+=r.returncode!=0
    print('CAUGHT' if r.returncode else 'SURVIVED',name,'|',len(f),'|',' ## '.join(f[:6]),flush=True)
print(f'RESULT {c}/{len(M)}')
