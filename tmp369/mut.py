import subprocess
F='packages/shared/src/fields.ts';K='packages/shared/src/task.ts';I='packages/shared/src/insights.ts';S='packages/shared/src/sync.ts'
C='!Number.isNaN(date.getTime()) && date.toISOString().startsWith(isoDate)'
P='date.getDate() === Number(isoDate.slice(8))'
M=[('바꾸지 않음',F,[]),
('로컬 자정으로 읽고 로컬 날로 견줌',F,[('new Date(isoDate)','new Date(`${isoDate}T00:00`)'),(C,P)]),
('UTC로 읽고 로컬 날로 견줌',F,[(C,P)]),
('로컬 자정으로 읽고 UTC로 다시 적음',F,[('new Date(isoDate)','new Date(`${isoDate}T00:00`)')]),
('달만 견줌',F,[('startsWith(isoDate)','startsWith(isoDate.slice(0, 7))')]),
('날만 견줌',F,[(C,'date.getUTCDate() === Number(isoDate.slice(8))')]),
('2월만 봄',F,[(C,"!isoDate.includes('-02-') || ("+C+")")]),
('2월을 늘 28일로',F,[(C,"!isoDate.endsWith('-02-29') && "+C)]),
('30일인 달을 보지 않음',F,[(C,"isoDate.endsWith('-31') || ("+C+")")]),
('문구를 뺌',F,[(", '달력에 있는 날짜여야 합니다'","")]),
('기간 응답의 업무까지 좁힘',S,[('  tasks: v.array(taskSchema),','  tasks: v.array(v.object({ ...taskSchema.entries, date: isoDateRequestSchema })),'),("import * as v from 'valibot';","import * as v from 'valibot';\nimport { isoDateRequestSchema } from './fields';")]),
('밀린 일의 업무까지 좁힘',I,[('tasks: v.array(taskSchema) })','tasks: v.array(v.object({ ...taskSchema.entries, date: isoDateRequestSchema })) })')]),
('수정 전체를 선택 밖으로',K,[('v.optional(isoDateRequestSchema)','isoDateRequestSchema')]),
]
for name,f,prs in M:
    src=s=open(f).read()
    for a,b in prs:
        assert a in s,(name,a); s=s.replace(a,b)
    open(f,'w').write(s)
    r=subprocess.run('cd packages/shared && NO_COLOR=1 bun test src',shell=True,capture_output=True,text=True)
    r2=subprocess.run('cd packages/shared && TZ=Asia/Seoul NO_COLOR=1 bun test src',shell=True,capture_output=True,text=True)
    r3=subprocess.run('cd packages/shared && TZ=America/New_York NO_COLOR=1 bun test src',shell=True,capture_output=True,text=True)
    open(f,'w').write(src)
    g=lambda x:'잡음' if x.returncode else '살아남음'
    print(f"## [mut] {name} | 기본 {g(r)} | 서울 {g(r2)} | 뉴욕 {g(r3)}",flush=True)
