import shlex,subprocess,sys
D='apps/web/src/entities/task/'
H,S,Y,F=D+'held-scopes.ts',D+'source-rows.ts',D+'task-sync.ts','apps/web/src/features/tasks/task-fields.tsx'
TEST='cd apps/web && vitest run src/entities/task src/app/detail-routes.test.ts src/features/tasks'
L="      if (!entry.loaded && isAnswered(scope)) {\n        entry.loaded = true;\n        onAnswered();\n      }\n"
M="return taskRows.refs((task) => task.id === scope.id && matchesAny(task, loadedScopes())).length > 0;"
K="      if (scope.kind !== 'task') return false;\n      "
MUTANTS=[
('대조(그대로)',H,L,L),
('고침을 뺌',H,L,''),
('바로 열되 받아 둔 범위로 안 침',H,L+"      return {\n        ready: entry.loaded ? true","      return {\n        ready: entry.loaded || isAnswered(scope) ? true"),
('답이 없으면 표시를 지움',H,L,"      entry.loaded = isAnswered(scope);\n"),
('처음 잡을 때만 봄',H,L,"      if (entry.refs === 1 && !entry.loaded && isAnswered(scope)) { entry.loaded = true; onAnswered(); }\n"),
('표시하고도 물음',H,"ready: entry.loaded ? true : readyFor(entry, asker)","ready: readyFor(entry, asker)"),
('원본에 있기만 하면 됨',S,M,"return taskRows.refs((task) => task.id === scope.id).length > 0;"),
('id를 안 봄',S,M,"return taskRows.refs((task) => matchesAny(task, loadedScopes())).length > 0;"),
('늘 그렇다고 함',S,M,"return true;"),
('범위 종류를 안 가림',S,K+M,"      return taskRows.refs((task) => matchesAny(task, [scope]) && matchesAny(task, loadedScopes())).length > 0;"),
('프로젝트도 가진 것으로 침',S,K+M,"      if (scope.kind === 'project') return true;\n"+K+M),
('델타를 안 당김',Y,"onAnswered: catchUp","onAnswered: () => {}"),
('이미 받은 범위를 다시 열 때도 당김',H,"if (!entry.loaded && isAnswered(scope)) {","if (entry.loaded || isAnswered(scope)) {"),
('당기되 실패를 안 알림',Y,"  function catchUp() {\n    if (realtime) feed.pullOrRetry();","  function catchUp() {\n    if (realtime) void feed.pull().catch(() => {});"),
('표시 없이 당기기만',H,"        entry.loaded = true;\n        onAnswered();","        onAnswered();"),
('늘 아니라고 넘김',Y,"isAnswered: (scope) => rows.hasLoaded(scope)","isAnswered: () => false"),
('받는 중인 범위도 받아 둔 것으로 침',Y,"isAnswered: (scope) => rows.hasLoaded(scope)","isAnswered: (scope) => scope.kind === 'task' && rows.tasks.refs((task) => task.id === scope.id && scopes.covers(task)).length > 0"),
('시트의 값을 상세가 뜰 때 쥠',F,None,None),
('시트의 길이만 상세가 뜰 때 쥠',F,"export function ScheduleSheet({ open, onClose, ...form }: ScheduleSheetProps) {\n  const t = useT();","export function ScheduleSheet({ open, onClose, ...given }: ScheduleSheetProps) {\n  const t = useT();\n  const [durationMin] = useState(given.durationMin);\n  const form = { ...given, durationMin };"),
('시트의 시각만 상세가 뜰 때 쥠',F,"export function ScheduleSheet({ open, onClose, ...form }: ScheduleSheetProps) {\n  const t = useT();","export function ScheduleSheet({ open, onClose, ...given }: ScheduleSheetProps) {\n  const t = useT();\n  const [startAt] = useState(given.startAt);\n  const form = { ...given, startAt };"),
('열어 둔 사이 바뀌면 고르던 값을 지움',F,"<ScheduleForm {...form} />","<ScheduleForm key={`${form.startAt}${form.durationMin}`} {...form} />"),
]
k,n=map(int,sys.argv[1].split('of'))
for i,(name,file,old,new) in enumerate(MUTANTS):
    if i%n!=k: continue
    src=open(file).read()
    if old is None: mutated=subprocess.check_output(['git','show','ba4a87c:'+file],text=True)
    else:
        if src.count(old)<1: print('## 못 찾음:',name); continue
        mutated=src.replace(old,new)
    open(file,'w').write(mutated)
    try: r=subprocess.run('timeout -k 5 300 bash -c '+shlex.quote(TEST),shell=True,capture_output=True,text=True,errors='replace')
    finally: open(file,'w').write(src)
    bad=sorted({l.strip()[-120:] for l in (r.stdout+r.stderr).splitlines() if ' FAIL ' in l})
    print(f"## {'잡음' if r.returncode else '통과'}: {name} | {len(bad)} | {' // '.join(bad[:4])}",flush=True)
