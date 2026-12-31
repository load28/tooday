W='apps/web/src/features/insights/'
T,C,D,V,O=[W+f for f in ('insight-text.ts','evidence-charts.tsx','diagnosis-list.tsx','insights-view.tsx','overdue-section.tsx')]
S,B='packages/shared/src/insights.ts','apps/bff/src/modules/task/insights.ts'
MUTANTS=[
('요일을 다시 number로',S,"const weekday = v.picklist(WEEKDAYS);","const weekday = v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(6));"),
('일요일을 빠뜨림',S,"[0, 1, 2, 3, 4, 5, 6] as const","[0, 1, 2, 3, 4, 5] as const"),
('1부터 셈',S,"[0, 1, 2, 3, 4, 5, 6] as const","[1, 2, 3, 4, 5, 6, 7] as const"),
('일요일부터 셈(웹)',T,"['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']","['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']"),
('두 요일이 바뀜',T,"'mon', 'tue',","'tue', 'mon',"),
('긴 이름과 짧은 이름이 바뀜: 진단',T,"weekdayLabel(t, params.weekday, 'long')","weekdayLabel(t, params.weekday, 'short')"),
('긴 이름과 짧은 이름이 바뀜: 차트',C,"weekdayLabel(t, row.weekday, 'short')","weekdayLabel(t, row.weekday, 'long')"),
('BFF가 요일을 거꾸로 냄',B,"WEEKDAYS.map((weekday)","[...WEEKDAYS].reverse().map((weekday)"),
('창에 없는 프로젝트에도 점',O,"{project ? <Dot size=\"sm\" tone={project.color ?? 'gray'} aria-label={project.name ?? undefined} /> : null}","<Dot size=\"sm\" tone={project?.color ?? 'gray'} aria-label={project?.name ?? undefined} />"),
('프로젝트 없음에는 점이 없음',O,"task.projectId === null ? { name: t.common.noProject, color: null } : projects.get(task.projectId)","projects.get(task.projectId)"),
('모션 줄이기를 거꾸로',V,"reduceMotion ? 'auto' : 'smooth'","reduceMotion ? 'smooth' : 'auto'"),
('모션 줄이기를 안 봄',V,"reduceMotion ? 'auto' : 'smooth'","reduceMotion ? 'smooth' : 'smooth'"),
('포커스를 안 옮김',V,"    section.focus({ preventScroll: true });\n",""),
('배열이 없을 수 있게 계약을 바꿈',S,"  insights: v.array(insightSchema),","  insights: v.optional(v.array(insightSchema)),"),

('이름 없는 프로젝트에는 점이 없음',O,"{project ? <Dot","{project?.name ? <Dot"),
('이름 없는 프로젝트를 프로젝트 없음으로 부름',O,"aria-label={project.name ?? undefined}","aria-label={project.name ?? t.common.noProject}"),
('프로젝트를 이름으로 찾음',O,"[row.projectId, row]","[row.name, row]"),
('색을 안 씀',O,"tone={project.color ?? 'gray'}","tone=\"gray\""),
('요일 이름 하나를 빠뜨림',T,"'sat', 'sun'] as const","'sat'] as const"),
('반올림을 버림으로',T,"return Math.round(ratio * 100)","return Math.floor(ratio * 100)"),
('다른 미디어 질의',V,"reduced-motion: reduce)","reduced-motion: no-preference)"),
('스크롤을 안 함',V,"    section.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });\n",""),
('byWeekday가 없을 수 있게 계약을 바꿈',S,"  byWeekday: v.array(\n    v.object({\n      weekday,\n      plannedCount: int0,\n      doneCount: int0,\n      completionRate: rate,\n    }),\n  ),","  byWeekday: v.optional(v.array(\n    v.object({\n      weekday,\n      plannedCount: int0,\n      doneCount: int0,\n      completionRate: rate,\n    }),\n  )),"),
('daily가 없을 수 있게 계약을 바꿈',S,"  daily: v.array(v.object({ date: isoDateSchema, plannedCount: int0, doneCount: int0, plannedMinutes: int0 })),","  daily: v.optional(v.array(v.object({ date: isoDateSchema, plannedCount: int0, doneCount: int0, plannedMinutes: int0 }))),"),
('byTimeBucket이 없을 수 있게 계약을 바꿈',S,"  byTimeBucket: v.array(v.object({ bucket: timeBucket, plannedCount: int0, doneCount: int0, completionRate: rate })),","  byTimeBucket: v.optional(v.array(v.object({ bucket: timeBucket, plannedCount: int0, doneCount: int0, completionRate: rate }))),"),
('overdue.tasks가 없을 수 있게 계약을 바꿈',S,"tasks: v.array(taskSchema) }),","tasks: v.optional(v.array(taskSchema)) }),"),
('바꾸지 않은 코드',S,"","")
]
import subprocess,sys,re
CHECKS=[('타입','(cd packages/shared && tsc --noEmit) && (cd apps/web && tsc --noEmit) && (cd apps/bff && tsc --noEmit)'),('웹','cd apps/web && vitest run src/features/insights src/entities/task/insights.fixture.test.ts'),('BFF','cd apps/bff && bun test src/modules/task/insights.test.ts src/task-insights.test.ts')]
k,n=map(int,sys.argv[1].split('/'))
for i,(name,file,old,new) in enumerate(MUTANTS):
    if i%n!=k: continue
    s=open(file).read()
    if old and s.count(old)<1: print('MUT|못 찾음|'+name); continue
    open(file,'w').write(s.replace(old,new) if old else s)
    got=[]
    for label,cmd in CHECKS:
        r=subprocess.run(['timeout','300','bash','-c',cmd],capture_output=True,text=True,errors='replace')
        if r.returncode:
            o=re.sub(r'\x1b\[[0-9;]*m','',r.stdout+r.stderr)
            got.append(label+':'+' // '.join(sorted({l.strip()[-90:] for l in o.splitlines() if ' FAIL ' in l or '(fail)' in l or 'error TS' in l})[:3]))
    open(file,'w').write(s)
    print(f"MUT|{'잡음' if got else '살아남음'}|{name}|{' ## '.join(got)}",flush=True)
