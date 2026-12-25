import subprocess,sys
F='apps/web/src/shared/time.ts'
LABEL="new Intl.DateTimeFormat(locale, { month: 'long', day: 'numeric', weekday }).format(date)"
WEEK="new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(date)"
M=[('바꾸지 않음','DAY_MIN','DAY_MIN'),
('UTC로 읽음','${iso}T00:00','${iso}'),
('UTC로 읽음(Z)','${iso}T00:00','${iso}T00:00Z'),
('요일 포맷터를 모듈에 붙잡음',WEEK,"((globalThis as any).W ??= new Intl.DateTimeFormat(locale, { weekday: 'short' })).format(date)"),
('날짜 포맷터를 모듈에 붙잡음',LABEL,"(((globalThis as any).D ??= {})[weekday] ??= new Intl.DateTimeFormat(locale, { month: 'long', day: 'numeric', weekday })).format(date)"),
('요일을 UTC로 적음',"{ weekday: 'short' }","{ weekday: 'short', timeZone: 'UTC' }"),
('날짜를 UTC로 적음',"day: 'numeric', weekday }","day: 'numeric', weekday, timeZone: 'UTC' }"),
('ISO를 UTC로 적음','`${date.getFullYear()}-${twoDigits(date.getMonth() + 1)}-${twoDigits(date.getDate())}`','date.toISOString().slice(0, 10)'),
('달만 UTC로 적음','date.getMonth()','date.getUTCMonth()'),
('해만 UTC로 적음','date.getFullYear()','date.getUTCFullYear()'),
('날만 UTC로 적음','date.getDate()','date.getUTCDate()'),
('달을 두 자리로 안 채움','twoDigits(date.getMonth() + 1)','date.getMonth() + 1'),
('날을 두 자리로 안 채움','twoDigits(date.getDate())','date.getDate()'),
('달에 1을 안 더함','date.getMonth() + 1','date.getMonth()'),
('달을 숫자로만 적음',"month: 'long'","month: 'numeric'"),
('기본 요일을 short로',"'short' = 'long'","'short' = 'short'"),
('24시로 안 자름','Math.min(DAY_MIN, total)','total'),
('0시로 안 자름','Math.max(0, Math.min(DAY_MIN, total))','Math.min(DAY_MIN, total)'),
('분을 뺌',' + Number(minute)',''),
('시를 두 자리로 안 채움','twoDigits(Math.floor(clamped / 60))','Math.floor(clamped / 60)'),
('분을 두 자리로 안 채움','twoDigits(clamped % 60)','clamped % 60'),
]
k,n=int(sys.argv[1]),int(sys.argv[2])
src=open(F).read()
for i,(name,a,b) in enumerate(M):
    if i%n!=k: continue
    if src.count(a)<1: print('## 못 찾음',name); continue
    open(F,'w').write(src.replace(a,b))
    res=[]
    for t in ('src/shared/time.test.ts',):
        r=subprocess.run(f'cd apps/web; timeout 300 vitest run {t}',shell=True,capture_output=True,text=True,errors='replace')
        res.append(('실패' if r.returncode else '통과')+str(len({l.strip() for l in (r.stdout+r.stderr).splitlines() if ' FAIL ' in l})))
    print(f'## {name} | time.test {res[0]}',flush=True)
    open(F,'w').write(src)
