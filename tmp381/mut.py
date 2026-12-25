import subprocess
F='apps/web/src/shared/time.ts';T='apps/web/src/shared/time.test.ts'
M=[('바꾸지 않음','DAY_MIN','DAY_MIN'),
('해만 UTC로 적음','date.getFullYear()','date.getUTCFullYear()'),
('달만 UTC로 적음','date.getMonth()','date.getUTCMonth()'),
('날만 UTC로 적음','date.getDate()','date.getUTCDate()'),
('서울 시각으로 읽음','${iso}T00:00','${iso}T00:00+09:00'),
('정오로 읽음','${iso}T00:00','${iso}T12:00'),
('언어를 안 넘김(날짜)',"DateTimeFormat(locale, { month",'DateTimeFormat(undefined, { month'),
('언어를 안 넘김(요일)',"DateTimeFormat(locale, { weekday",'DateTimeFormat(undefined, { weekday'),
('요일 약칭을 long으로',"{ weekday: 'short' }","{ weekday: 'long' }"),
('시를 반올림','Math.floor(clamped / 60)','Math.round(clamped / 60)'),
('끝 시각에 기간을 안 더함','timeToMin(startAt) + durationMin','timeToMin(startAt)'),
('해를 붙임',"{ month: 'long'","{ year: 'numeric', month: 'long'"),
('ISO를 UTC로 적음','`${date.getFullYear()}-${twoDigits(date.getMonth() + 1)}-${twoDigits(date.getDate())}`','date.toISOString().slice(0, 10)'),
('날짜를 UTC로 적음',"day: 'numeric', weekday }","day: 'numeric', weekday, timeZone: 'UTC' }"),
('요일을 UTC로 적음',"{ weekday: 'short' }","{ weekday: 'short', timeZone: 'UTC' }"),
('UTC로 읽음','${iso}T00:00','${iso}'),
('날짜 포맷터를 모듈에 붙잡음',"new Intl.DateTimeFormat(locale, { month: 'long', day: 'numeric', weekday }).format(date)","(((globalThis as any).D ??= {})[weekday] ??= new Intl.DateTimeFormat(locale, { month: 'long', day: 'numeric', weekday })).format(date)"),
('요일 포맷터를 모듈에 붙잡음',"new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(date)","((globalThis as any).W ??= new Intl.DateTimeFormat(locale, { weekday: 'short' })).format(date)"),
]
src=open(F).read(); t=open(T).read()
a=t.index("vi.stubEnv('TZ', zone)"); b=t.index("describe('formatDateLabel (ko)'")
new=t[:a]+t[a:b].replace("2026-05-02","2026-01-01").replace("toEqual([2, 0])","toEqual([1, 0])").replace("5월 2일 (토)","1월 1일 (목)").replace("toBe('토')","toBe('목')")+t[b:]
assert new!=t
def run():
    r=subprocess.run('cd apps/web; timeout 200 vitest run src/shared/time.test.ts',shell=True,capture_output=True,text=True,errors='replace')
    return ('실패' if r.returncode else '통과')+str(len({l.strip() for l in (r.stdout+r.stderr).splitlines() if ' FAIL ' in l}))
for n,x,y in M:
    if x not in src: print('## 못 찾음',n); continue
    open(F,'w').write(src.replace(x,y)); o=[]
    for tt in (t,new): open(T,'w').write(tt); o.append(run())
    print(f'## {n} | 지금 테스트 {o[0]} | 1월 1일로 바꾼 테스트 {o[1]}',flush=True)
open(F,'w').write(src);open(T,'w').write(t)
