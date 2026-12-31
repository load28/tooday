import shlex,subprocess,sys
F='apps/web/src/features/tasks/'
S,D,N=F+'task-fields.tsx',F+'task-detail-screen.tsx',F+'new-task-screen.tsx'
TEST='cd apps/web && vitest run src/features/tasks src/app/task-screens-lost-answer.test.tsx src/app/task-screens-offline.test.tsx'
A="    ...(shown.startAt !== startAt && { startAt: shown.startAt }),\n"
B="    ...(shown.durationMin !== durationMin && { durationMin: shown.durationMin }),\n"
O="export function ScheduleSheet({ open, onClose, ...fields }: ScheduleFieldsProps & { open: boolean }) {\n  const t = useT();\n"
DR="  const [draft, setDraft] = useState<Partial<Schedule>>({});\n"
MUTANTS=[
('대조(그대로)',S,A,A),
('둘 다 보냄',S,A+B,"    startAt: shown.startAt,\n    durationMin: shown.durationMin,\n"),
('시각은 늘 보냄',S,A,"    startAt: shown.startAt,\n"),
('길이는 늘 보냄',S,B,"    durationMin: shown.durationMin,\n"),
('열 때의 값을 초안으로 쥠',S,"useState<Partial<Schedule>>({})","useState<Partial<Schedule>>({ startAt, durationMin })"),
('새 값이 초안을 이김',S,"{ startAt, durationMin, ...draft }","{ ...draft, startAt, durationMin }"),
('한 칸을 고치면 다른 칸의 초안을 잃음',S,"({ ...current, ...fields })","({ ...fields })"),
('바뀐 것이 없어도 적용',S,"(Object.keys(changed).length > 0 ? onApply(changed) : onClose())","onApply(changed)"),
('바뀐 것이 없으면 아무 일도 안 함',S,": onClose())",": undefined)"),
('시각이 비어도 적용',S,"disabled={shown.startAt === ''}","disabled={false}"),
('초안을 시트 바깥에 둠',S,None,None),
('상세가 시각을 안 이음',D,"rescheduleTask.mutate({ taskId, ...changed })","rescheduleTask.mutate({ taskId, durationMin: changed.durationMin })"),
('상세가 길이를 지금 화면의 값으로 채움',D,"{ taskId, ...changed }","{ taskId, durationMin: task.durationMin, ...changed }"),
('상세가 적용 뒤 안 닫음',D,"          rescheduleTask.mutate({ taskId, ...changed });\n          setTaskDetailSheet(null);","          rescheduleTask.mutate({ taskId, ...changed });"),
('새 업무가 시각을 안 이음',N,"          if (changed.startAt !== undefined) form.setFieldValue('startAt', changed.startAt);\n",""),
('새 업무가 길이를 안 이음',N,"          if (changed.durationMin !== undefined) form.setFieldValue('durationMin', changed.durationMin);\n",""),
]
k,n=map(int,sys.argv[1].split('of'))
for i,(name,file,old,new) in enumerate(MUTANTS):
    if i%n!=k: continue
    src=open(file).read()
    if old is None:
        mutated=src.replace(DR,'').replace(O,O+DR).replace("<ScheduleFields onClose={onClose} {...fields} />","<ScheduleFields onClose={onClose} {...fields} draft={draft} setDraft={setDraft} />").replace("function ScheduleFields({ startAt, durationMin, onClose, onApply }: ScheduleFieldsProps) {","function ScheduleFields({ startAt, durationMin, onClose, onApply, draft, setDraft }: any) {").replace("setDraft((current) =>","setDraft((current: any) =>")
        assert mutated.count('useState<Partial<Schedule>>')==1 and mutated!=src
    else:
        if src.count(old)!=1: print('## 못 찾음:',name,src.count(old)); continue
        mutated=src.replace(old,new)
    open(file,'w').write(mutated)
    try: r=subprocess.run('timeout -k 5 300 bash -c '+shlex.quote(TEST),shell=True,capture_output=True,text=True,errors='replace')
    finally: open(file,'w').write(src)
    bad=sorted({l.strip()[-110:] for l in (r.stdout+r.stderr).splitlines() if ' FAIL ' in l})
    print(f"## {'잡음' if r.returncode else '통과'}: {name} | {len(bad)} | {' // '.join(bad[:3])}",flush=True)
