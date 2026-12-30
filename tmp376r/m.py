import subprocess,re
D='apps/bff/src/modules/task/'
F,R,M,G=D+'insights.ts',D+'router.ts',D+'adapters/memory/tasks.ts',D+'diagnosis.ts'
P='input.tasks.filter(isWithin(previous))'
NAME="      (a.name ?? '').localeCompare(b.name ?? '') ||\n"
ID=" ||\n      (a.projectId ?? '').localeCompare(b.projectId ?? ''),"
GB='groupBy(tasks, ({ projectId }) => projectId)'
CMD='cd apps/bff && NO_COLOR=1 bun test src/modules/task/insights.test.ts src/task-insights.test.ts'
X={
'unchanged':(F,P,P),
'router-count':(R,'overdueCount: overdue.count','overdueCount: overdue.tasks.length'),
'response-count':(F,'overdue: { count: overdueCount,','overdue: { count: input.overdue.length,'),
'weekday-prev':(F,'countByWeekday(tasks);','countByWeekday(input.tasks);'),
'prev-last-day':(F,P,'input.tasks.filter(({ date }) => date >= previous.from && date < previous.to)'),
'zero-rate':(F,'current.completionRate === null ||','!current.completionRate ||'),
'unknown-merged':(F,GB,'groupBy(tasks, ({ projectId }) => (projectId !== null && projectById.has(projectId) ? projectId : null))'),
'no-name-order':(F,NAME,''),
'no-id-order':(F,ID,','),
'no-name-id-order':(F,NAME+ID[4:],'      0,'),
'NEW response-count-min':(F,'overdue: { count: overdueCount,','overdue: { count: Math.min(overdueCount, OVERDUE_LIMIT),'),
'NEW store-count-limited':(M,'count: overdue.length','count: overdue.slice(0, limit).length'),
'NEW prev-both-ends':(F,P,'input.tasks.filter(({ date }) => date > previous.from && date < previous.to)'),
'NEW prev-shift-back':(F,P,'input.tasks.filter(isWithin({ from: addDays(previous.from, -1), to: addDays(previous.to, -1) }))'),
'NEW prev-shift-forward':(F,P,'input.tasks.filter(isWithin({ from: addDays(previous.from, 1), to: addDays(previous.to, 1) }))'),
'NEW prev-7days-only':(F,P,'input.tasks.filter(isWithin({ from: previous.from, to: addDays(previous.from, 6) }))'),
'NEW delta-floor-0':(F,'return pointsBetween(current.completionRate, previous.completionRate);','return Math.max(0, pointsBetween(current.completionRate, previous.completionRate));'),
'NEW delta-abs':(F,'return pointsBetween(current.completionRate, previous.completionRate);','return Math.abs(pointsBetween(current.completionRate, previous.completionRate));'),
'NEW rate-zero-null':(F,'completionRate: rateOf(counts)','completionRate: rateOf(counts) || null'),
'NEW weekday-prev-when-empty':(F,'countByWeekday(tasks);','countByWeekday([...tasks, ...previousTasks.filter((p) => !tasks.some((t) => weekdayOf(t.date) === weekdayOf(p.date)))]);'),
'NEW weekday-shift':(F,'({ weekday, ...countsOf(tasksByWeekday.get(weekday) ?? []) })','({ weekday, ...countsOf(tasksByWeekday.get((weekday + 6) % 7) ?? []) })'),
'NEW same-name-merged':(F,GB,"groupBy(tasks, ({ projectId }) => [...projectById.values()].find(({ name }) => name === projectById.get(projectId ?? '')?.name)?.id ?? projectId)"),
'NEW unknown-named-by-id':(F,'name: project?.name ?? null','name: project?.name ?? projectId'),
'NEW unknown-tied-as-none':(F,'Number(a.projectId === null) - Number(b.projectId === null)','Number(a.name === null) - Number(b.name === null)'),
'NEW limit-raised-50':(F,'OVERDUE_LIMIT = 20','OVERDUE_LIMIT = 50'),
'NEW limit-lowered-3':(F,'OVERDUE_LIMIT = 20','OVERDUE_LIMIT = 3'),
}
def go(name,cmd,detail=True):
    r=subprocess.run(cmd,shell=True,capture_output=True,text=True,errors='replace')
    o=(r.stdout+r.stderr).splitlines()
    print('##',name,'exit',r.returncode,[l.strip() for l in o if re.fullmatch(r' *\d+ (pass|fail|skip)',l)],sorted({l for l in o if l.startswith('CLOCK')}),flush=True)
    f=sorted({l.strip()[:150] for l in o if l.startswith('(fail)')})
    for l in f[:5]: print('   ',l)
    if len(f)==1:
        i=next((i for i,l in enumerate(o) if l.startswith('error:')),None)
        if i is not None: print('\n'.join('      | '+l for l in o[i:i+24] if l.strip() and ' at ' not in l),flush=True)
KEEP=['unchanged','unknown-merged','NEW unknown-tied-as-none','NEW unknown-named-by-id','NEW none-first']
X['NEW none-first']=(F,'Number(a.projectId === null) - Number(b.projectId === null)','Number(b.projectId === null) - Number(a.projectId === null)')
X['NEW no-none-last']=(F,'      Number(a.projectId === null) - Number(b.projectId === null) ||\n','')
X['NEW unknown-dropped']=(F,GB,'groupBy(tasks.filter(({ projectId }) => projectId === null || projectById.has(projectId)), ({ projectId }) => projectId)')
KEEP+=['NEW no-none-last','NEW unknown-dropped']
for n,(f,a,b) in [(k,X[k]) for k in KEEP]:
    s=open(f).read(); assert s.count(a)==1,(n,s.count(a))
    open(f,'w').write(s.replace(a,b))
    try: go(n,CMD)
    finally: open(f,'w').write(s)
