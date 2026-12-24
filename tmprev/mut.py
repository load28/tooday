import subprocess,re
T='apps/web/src/shared/today.ts';R='apps/web/src/routes/_app/_tabs/%s/route.tsx';S='apps/web/src/features/today/today-screen.tsx'
M=[
('control',T,'',''),
('no clear before look',T,"      clearTimeout(timer);\n      const day","      const day"),
('no leave check',T,"      if (left.signal.aborted) return;\n",""),
('no unmount clear',T,"      left.abort();\n      clearTimeout(timer);","      left.abort();"),
('overlap',T,"if (preparing || ","if ("),
('failures not counted',T,"      failures += 1;\n",""),
('always move',T,"      if (isReady) {","      if (isReady || true) {"),
('visibility listener kept',T,"look, { signal: left.signal })","look)"),
('today old range',R%'today',"weekRange(day)","weekRange(openedOn)"),
('today projects only',R%'today',"preload({ kind: 'range', ...weekRange(day) }));","preload({ kind: 'projects' }));"),
('insights fixed period',R%'insights',"days: periodAtom.get()","days: 28"),
('insights prefetch',"apps/web/src/entities/task/insights.ts","queryClient.fetchQuery(options(input))","queryClient.prefetchQuery(options(input))"),
('out of range first day',S,"?? days[TODAY_INDEX]","?? days[0]"),
('today stays picked',S,"setPickedDate(date === today ? null : date)","setPickedDate(date)"),
('loader value wins',R%'today',"<TodayScreen today={today} />","<TodayScreen today={openedOn} />"),
('date in submit content',"apps/web/src/features/tasks/new-task-screen.tsx","submitOnce(toNewTask(value), (newTask) => createTask.mutateAsync({ ...newTask, date: readToday() }))","submitOnce({ ...toNewTask(value), date: readToday() }, createTask.mutateAsync)"),
]
for n,f,a,b in M:
    o=open(f).read()
    assert a in o,n
    open(f,'w').write(o.replace(a,b,1))
    p=subprocess.run('cd apps/web && NO_COLOR=1 timeout 200 bunx --no-install vitest run src/shared/today.test.tsx src/app/day-change.test.tsx 2>&1',shell=True,capture_output=True,text=True)
    m=re.findall(r'Tests .*',p.stdout)
    print('@@MUT',n,'|','CAUGHT' if p.returncode else 'PASS','|',m,flush=True)
    open(f,'w').write(o)
