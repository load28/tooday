import json,os,subprocess,sys
side,k,n=sys.argv[1],int(sys.argv[2]),int(sys.argv[3])
E='apps/web/src/entities/task/'
NEW=['server-cache','task-sync','task-sync-cursor','commands','aggregates','project-load','open-collection']
if side=='old': open(E+'server-cache.test.ts','w').write(subprocess.check_output(['git','show','b781cb0:'+E+'server-cache.test.ts'],text=True))
files=['src/entities/task/'+f+'.test.ts' for f in (NEW if side=='new' else NEW[:1])]
T,C,M,A=[E+f+'.ts' for f in ['task-sync','server-cache','commands','aggregates']]
FREE='new AbortController().signal'
MUT=[
('액션 이름을 잃음',C,"sync.whileActing(id, async","sync.whileActing('', async"),
('집계에 끊는 신호를 넘기지 않음',C,"    untilCursor: openProjectSource,\n    signal: abort.signal,","    untilCursor: openProjectSource,\n    signal: "+FREE+","),
('동기화에 끊는 신호를 넘기지 않음',C,"createTaskSync({\n    transport,\n    signal: abort.signal,","createTaskSync({\n    transport,\n    signal: "+FREE+","),
('액션에 끊는 신호를 넘기지 않음',C,"    projects,\n    transport,\n    signal: abort.signal,","    projects,\n    transport,\n    signal: "+FREE+","),
('동기화에 gcTime을 넘기지 않음',C,"    signal: abort.signal,\n    gcTime,\n    realtime","    signal: abort.signal,\n    gcTime: TASK_GC_MS,\n    realtime"),
('화면 조회의 gcTime이 다름',C,"query: taskQuery({ tasks }, scope), gcTime }","query: taskQuery({ tasks }, scope), gcTime: TASK_GC_MS }"),
('프로젝트 조회의 gcTime이 다름',C,"q.from({ project: projects }), gcTime }","q.from({ project: projects }), gcTime: TASK_GC_MS }"),
('범위를 열 때 프로젝트를 열지 않음',C,"    void openCollection(projects).catch(() => {});\n    const opened","    const opened"),
('범위만 열고 프로젝트를 기다리지 않음',C,"await openTasksCarryingProjects(scope);\n","return await openTasksCarryingProjects(scope);\n"),
('범위를 기다리지 않음',C,"await openTasksCarryingProjects(scope);\n","void openTasksCarryingProjects(scope).catch(() => {});\n"),
('프로젝트 조회를 열지 않음',C,"    await openCollection(projectView());\n",""),
('빈 커서를 0으로 실음',C,"        userId,\n        cursor,\n","        userId,\n        cursor: cursor ?? 0,\n"),
('프로젝트를 검증하지 않고 실음',C,"[...projects.values()].map((project) => parseOutput('project', projectSchema, project))","[...projects.values()]"),
('다시 읽을 때 프로젝트를 빼지 않음',T,"projects: rows.projects.refs() };","projects: [] };"),
('다시 맞출 때 있던 행을 빼지 않음',T,"rows.heldIn(asked)","rows.heldIn([])"),
('묻는 이를 구분하지 않음',T,"subset.subscription ?? subset","subset"),
('당길 때마다 집계를 새로 읽음',T,"onPulled: aggregates.refreshIfOutdated","onPulled: aggregates.invalidate"),
('지운 것을 넣기 전에 집계에 알림',T,"await rows.tasks.remove(","void rows.tasks.remove("),
('프로젝트가 끝나도 세지 않음',T,"        rows.projects.detach();\n        releaseSource();","        rows.projects.detach();"),
('업무가 끝나도 세지 않음',T,"          scopes.clear();\n          releaseSource();","          scopes.clear();"),
('이른 스냅샷이 아니어도 다시 당김',T,"if (rewinds && realtime)","if (realtime)"),
('SSE가 없어도 다시 당김',T,"if (rewinds && realtime)","if (rewinds)"),
('지우기를 줄에 세우지 않음',M,"await send(taskId, () => transport.remove(taskId, signal));","await transport.remove(taskId, signal);"),
('만든 것을 넣기를 기다리지 않음',M,"await deps.confirmTask(action, task);","void deps.confirmTask(action, task);"),
('버전을 적은 뒤에 셈',A,"      outdated ||= projects.some(isUnreportedProject) || tasks.some(isUnreportedTask);\n      recordVersions(tasks);","      recordVersions(tasks);\n      outdated ||= projects.some(isUnreportedProject) || tasks.some(isUnreportedTask);"),
('낮은 버전으로 덮음',A,"const unreported = changes.filter(isUnreportedTask);","const unreported = changes;"),
]
def run():
    if os.path.exists('/tmp/r.json'): os.remove('/tmp/r.json')
    r=subprocess.run(['timeout','-k','5','150','node_modules/.bin/vitest','run','--reporter=json','--outputFile=/tmp/r.json',*files],cwd='apps/web',capture_output=True,text=True)
    if not os.path.exists('/tmp/r.json'): return 'NOJSON rc=%d %s'%(r.returncode,(r.stdout+r.stderr)[-200:]),None
    t=[a for f in json.load(open('/tmp/r.json'))['testResults'] for a in f['assertionResults']]
    return len(t),sorted(a['title'] for a in t if a['status']!='passed')
for i,(name,file,old,new) in enumerate([('변이 없음',C,'','')]+MUT):
    if i and i%n!=k: continue
    src=open(file).read()
    if i and src.count(old)!=1: print('##J',json.dumps({'name':name,'count':src.count(old)},ensure_ascii=False),flush=True); continue
    if i: open(file,'w').write(src.replace(old,new))
    try: total,bad=run()
    finally: open(file,'w').write(src)
    print('##J',json.dumps({'name':name,'total':total,'bad':bad},ensure_ascii=False),flush=True)
