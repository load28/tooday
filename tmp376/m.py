import subprocess,sys
D='apps/bff/src/modules/task/'
F,R,A=D+'insights.ts',D+'router.ts',D+'diagnosis.ts'
P='input.tasks.filter(isWithin(previous))'
NAME="      (a.name ?? '').localeCompare(b.name ?? '') ||\n"
ID=" ||\n      (a.projectId ?? '').localeCompare(b.projectId ?? ''),"
G='groupBy(tasks, ({ projectId }) => projectId)'
GAP={
'none':(F,P,P),
'router-count':(R,'overdueCount: overdue.count','overdueCount: overdue.tasks.length'),
'response-count':(F,'overdue: { count: overdueCount,','overdue: { count: input.overdue.length,'),
'weekday-prev':(F,'countByWeekday(tasks);','countByWeekday(input.tasks);'),
'prev-last-day':(F,P,'input.tasks.filter(({ date }) => date >= previous.from && date < previous.to)'),
'zero-rate':(F,'current.completionRate === null ||','!current.completionRate ||'),
'unknown-merged':(F,G,'groupBy(tasks, ({ projectId }) => (projectId !== null && projectById.has(projectId) ? projectId : null))'),
'no-name-id-order':(F,NAME+ID[4:],'      0,'),
'no-name-order':(F,NAME,''),
'no-id-order':(F,ID,','),
}
MORE={
'bucket-prev':(F,'countByTimeBucket(tasks);','countByTimeBucket(input.tasks);'),
'project-prev':(F,'countByProject(tasks, projects);','countByProject(input.tasks, projects);'),
'prev-first-day':(F,P,'input.tasks.filter(({ date }) => date > previous.from && date <= previous.to)'),
'prev-one-day-more':(F,P,'input.tasks.filter(({ date }) => date >= previous.from && date <= current.from)'),
'windows-prev-to-short':(F,'to: addDays(today, -days - 1)','to: addDays(today, -days - 2)'),
'name-reversed':(F,"(a.name ?? '').localeCompare(b.name ?? '')","(b.name ?? '').localeCompare(a.name ?? '')"),
'id-reversed':(F,"(a.projectId ?? '').localeCompare(b.projectId ?? '')","(b.projectId ?? '').localeCompare(a.projectId ?? '')"),
'id-before-name':(F,NAME+ID[4:],"      (a.projectId ?? '').localeCompare(b.projectId ?? '') ||\n"+NAME[:-4]+','),
'diagnosis-count':(F,'diagnose({ overdueCount, patterns })','diagnose({ overdueCount: input.overdue.length, patterns })'),
'diagnosis-capped':(F,'diagnose({ overdueCount, patterns })','diagnose({ overdueCount: Math.min(overdueCount, OVERDUE_LIMIT), patterns })'),
'weekday-only-prev':(F,'countByWeekday(tasks);','countByWeekday(previousTasks);'),
'unknown-dropped':(F,G,'groupBy(tasks.filter(({ projectId }) => projectId === null || projectById.has(projectId)), ({ projectId }) => projectId)'),
'zero-prev-rate':(F,'previous.completionRate === null)','!previous.completionRate)'),
'min-prev-sample-6':(F,'MIN_PREV_SAMPLE = 5','MIN_PREV_SAMPLE = 6'),
}
def run(name,spec,cmd):
    f,a,b=spec; s=open(f).read(); assert s.count(a)==1,(name,s.count(a))
    open(f,'w').write(s.replace(a,b))
    r=subprocess.run(cmd,shell=True,capture_output=True,text=True,errors='replace'); open(f,'w').write(s)
    o=(r.stdout+r.stderr).splitlines()
    fails=sorted({l.strip()[:140] for l in o if l.startswith('(fail)')})
    tot=[l.strip() for l in o if l.strip().split(' ')[-1] in('pass','fail','skip') and l.strip()[0].isdigit()]
    print('##',name,'CAUGHT' if r.returncode else 'SURVIVED',r.returncode,tot,flush=True)
    for l in fails[:6]: print('   ',l,flush=True)
if sys.argv[1]=='gap': run(sys.argv[2],GAP[sys.argv[2]],'cd apps/bff && NO_COLOR=1 bun test src')
else:
    for n,s in {**GAP,**MORE}.items(): run(n,s,'cd apps/bff && NO_COLOR=1 bun test src/modules/task/insights.test.ts src/task-insights.test.ts')
