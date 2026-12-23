import subprocess,os
os.environ['NO_COLOR']='1'
E='apps/web/src/entities/task/'; F=E+'aggregate-retry.ts'; S=E+'summaries.ts'; I=E+'insights.ts'; V=E+'server-cache.ts'
N='apps/web/src/features/insights/insights-screen.tsx'
SR='...retryRefetch(queryClient, queryKey),'
CS='      void queryClient.cancelQueries({ queryKey });\n      void queryClient.invalidateQueries({ queryKey }).catch'
CI='      void queryClient.cancelQueries({ queryKey: rootKey });\n      void queryClient.invalidateQueries({ queryKey: rootKey }).catch'
M=[
 ('프로젝트 집계만 기본 간격',S,SR,SR+' retryDelay: undefined,'),
 ('인사이트만 기본 간격',I,SR,SR+' retryDelay: undefined,'),
 ('프로젝트 집계만 1초 고정',S,SR,SR+' retryDelay: 1000,'),
 ('인사이트만 1초 고정',I,SR,SR+' retryDelay: 1000,'),
 ('프로젝트 집계만 세 번',S,SR,SR+' retry: 3,'),
 ('인사이트만 세 번',I,SR,SR+' retry: 3,'),
 ('4xx처럼 특정 오류만 다시(오류 문구)',F,'retry: () => ',"retry: (_n: number, e: Error) => e.message !== '503' && "),
 ('프로젝트: 새 변경이 와도 기다리던 재시도를 두기',S,CS,'      void queryClient.invalidateQueries({ queryKey }, { cancelRefetch: false }).catch'),
 ('인사이트: 새 변경이 와도 기다리던 재시도를 두기',I,CI,'      void queryClient.invalidateQueries({ queryKey: rootKey }, { cancelRefetch: false }).catch'),
 ('프로젝트: cancelQueries만 빼기',S,'      void queryClient.cancelQueries({ queryKey });\n',''),
 ('인사이트: cancelQueries만 빼기',I,'      void queryClient.cancelQueries({ queryKey: rootKey });\n',''),
 ('프로젝트 집계의 clear 빼기',V,'      summaries.clear();\n',''),
 ('인사이트의 abort 신호 무시',I,'AbortSignal.any([signal, context.signal])','context.signal'),
 ('인사이트가 떠나도 이어짐(신호를 읽지 않음)',I,'AbortSignal.any([signal, context.signal])','signal'),
 ('화면 잠금을 바로 풀기',N,'!insights.isFetching && settling','settling'),
 ('화면 잠금: 첫 실패에 풀기',N,'!insights.isFetching && settling','(!insights.isFetching || insights.failureCount > 0) && settling'),
 ('화면 잠금: 멈춘 동안도 유지(제안)',N,'!insights.isFetching && settling',"insights.fetchStatus === 'idle' && settling"),
]
T='node_modules/.bin/vitest run src/entities/task src/features/insights'
def run():
    r=subprocess.run(T,shell=True,cwd='apps/web',capture_output=True,text=True)
    return r.returncode,[l.strip()[:70] for l in r.stdout.splitlines() if l.strip().startswith('×')],r.stdout+r.stderr
code,f,out=run(); print('BASE RESULT',code,f)
if code: print(out[-3000:])
for name,p,a,b in M:
    s=open(p).read(); assert s.count(a)==1,(name,s.count(a))
    open(p,'w').write(s.replace(a,b)); code,f,_=run(); open(p,'w').write(s)
    print('CAUGHT' if code else 'SURVIVED',code,name,'|',len(f),'|',' ## '.join(f[:5]),flush=True)
