import sys
F='apps/bff/src/modules/task/insights.ts'
s=open(F).read()
def r(a,b):
    global s
    assert s.count(a)==1,(a,s.count(a)); s=s.replace(a,b)
r('countByWeekday(tasks);','countByWeekday(input.tasks);')
r('countByTimeBucket(tasks);','countByTimeBucket(input.tasks);')
r('countByProject(tasks, projects);','countByProject(input.tasks, projects);')
r('current.completionRate === null ||','!current.completionRate ||')
r('groupBy(tasks, ({ projectId }) => projectId)','groupBy(tasks, ({ projectId }) => (projectId !== null && projectById.has(projectId) ? projectId : null))')
r('input.tasks.filter(isWithin(previous))','input.tasks.filter(({ date }) => date >= previous.from && date < previous.to)')
r('overdue: { count: overdueCount,','overdue: { count: input.overdue.length,')
r("      (a.name ?? '').localeCompare(b.name ?? '') ||\n      (a.projectId ?? '').localeCompare(b.projectId ?? ''),","      0,")
open(F,'w').write(s)
