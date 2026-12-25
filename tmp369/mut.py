import subprocess
F='packages/shared/src/fields.ts';K='packages/shared/src/task.ts';I='packages/shared/src/insights.ts';S='packages/shared/src/sync.ts'
C='!Number.isNaN(date.getTime()) && date.toISOString().startsWith(isoDate)'
Y='Number(isoDate.slice(0, 4))'
L=lambda feb:f"Number(isoDate.slice(8)) <= [31, {feb}, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][Number(isoDate.slice(5, 7)) - 1]!"
OLD="v.object({ from: isoDateSchema, to: isoDateSchema })"
M=[('바꾸지 않음',F,[]),
('늘 받음',F,[(C,'true')]),
('읽히기만 하면 받음',F,[(C,'!Number.isNaN(date.getTime())')]),
('해만 봄',F,[('startsWith(isoDate)','startsWith(isoDate.slice(0, 4))')]),
('2월을 늘 29일로',F,[(C,L('29'))]),
('4년마다 윤년',F,[(C,L(f'{Y} % 4 ? 28 : 29'))]),
('100년은 늘 평년',F,[(C,L(f'{Y} % 4 || {Y} % 100 === 0 ? 28 : 29'))]),
('읽히는지 보지 않음',F,[('!Number.isNaN(date.getTime()) && ','')]),
('형식을 보지 않음',F,[('v.pipe(isoDateSchema, v.check','v.pipe(v.string(), v.check')]),
('생성만 옛 스키마',K,[('  date: isoDateRequestSchema,','  date: isoDateSchema,')]),
('수정만 옛 스키마',K,[('v.optional(isoDateRequestSchema)','v.optional(isoDateSchema)')]),
('from만 옛 스키마',K,[('from: isoDateRequestSchema','from: isoDateSchema')]),
('to만 옛 스키마',K,[('to: isoDateRequestSchema','to: isoDateSchema')]),
('range만 옛 스키마',K,[('v.object(taskRangeEntries)',OLD)]),
('scope만 옛 스키마',S,[('...taskRangeEntries','from: isoDateSchema, to: isoDateSchema'),("import * as v from 'valibot';","import * as v from 'valibot';\nimport { isoDateSchema } from './fields';")]),
('오늘만 옛 스키마',I,[('today: isoDateRequestSchema','today: isoDateSchema')]),
('답까지 좁힘',K,[('  date: isoDateSchema,','  date: isoDateRequestSchema,')]),
]
for name,f,prs in M:
    src=s=open(f).read()
    for a,b in prs:
        assert a in s,(name,a); s=s.replace(a,b)
    open(f,'w').write(s)
    r=subprocess.run('cd packages/shared && NO_COLOR=1 bun test src',shell=True,capture_output=True,text=True)
    open(f,'w').write(src)
    bad=sorted({l.strip()[:110] for l in (r.stdout+r.stderr).splitlines() if '(fail)' in l})
    print(f"## [mut] {'잡음' if r.returncode else '살아남음'}: {name} | {len(bad)} | {' // '.join(bad[:3])}",flush=True)
