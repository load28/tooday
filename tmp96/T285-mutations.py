from harness import *
E='apps/web/src/entities/task/'; F=E+'aggregate-retry.ts'
T=('bunx vitest run src/entities/task','apps/web')
run([
 ('다시 읽지 않음(옛 코드)',[(F,'client.getQueryData(queryKey) !== undefined','false')],T),
 ('처음 읽기도 다시 읽음',[(F,'client.getQueryData(queryKey) !== undefined','true')],T),
 ('세 번만',[(F,'retry: () => client.getQueryData(queryKey) !== undefined','retry: (n: number) => n < 3 && client.getQueryData(queryKey) !== undefined')],T),
 ('쉬지 않고 다시 읽음',[(F,'fullJitterDelayMs(failures, RETRY_BACKOFF)','0')],T),
 ('간격이 늘지 않음',[(F,'fullJitterDelayMs(failures,','fullJitterDelayMs(0,')],T),
 ('집계만 빠뜨림',[(E+'summaries.ts','        ...retryRefetch(queryClient, queryKey),\n','        retry: false,\n')],T),
 ('인사이트만 빠뜨림',[(E+'insights.ts','        ...retryRefetch(queryClient, queryKey),\n','        retry: false,\n')],T),
 ('인사이트가 다른 열쇠를 봄',[(E+'insights.ts','retryRefetch(queryClient, queryKey)','retryRefetch(queryClient, rootKey)')],T),
])
