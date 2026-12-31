import shlex,subprocess,sys
F='apps/web/src/features/tasks/'
S,D,N=F+'task-fields.tsx',F+'task-detail-screen.tsx',F+'new-task-screen.tsx'
TEST='cd apps/web && vitest run src/features/tasks src/entities/task src/app/task-screens-lost-answer.test.tsx src/app/task-screens-offline.test.tsx'
A="    ...(shown.startAt !== startAt && { startAt: shown.startAt }),\n"
B="    ...(shown.durationMin !== durationMin && { durationMin: shown.durationMin }),\n"
O="export function ScheduleSheet({ open, onClose, ...fields }: ScheduleFieldsProps & { open: boolean }) {\n  const t = useT();\n"
DR="  const [draft, setDraft] = useState<Partial<Schedule>>({});\n"
C='apps/web/src/entities/task/commands.ts'
B2='apps/web/src/shared/ui/bottom-sheet.tsx'
MUTANTS=[
('대조(그대로)',S,A,A),
('둘 다 보냄',S,A+B,"    startAt: shown.startAt,\n    durationMin: shown.durationMin,\n"),
('초안을 시트 바깥에 둠',S,None,None),
('시트가 닫혀도 안쪽을 안 뗌',B2,"      unmountOnExit\n",""),
('열 때의 값과 견줌',S,"  const shown = { startAt, durationMin, ...draft };\n","  const [first] = useState({ startAt, durationMin });\n  const shown = { ...first, ...draft };\n"),
('초안에 있는 칸을 그대로 보냄',S,A+B,"    ...draft,\n"),
('초안만 보고 길이는 원격을 안 보임',S,"{ startAt, durationMin, ...draft }","{ startAt, durationMin: 30, ...draft }"),
('빈 시각이 지금 값으로 보임',S,"const shown = { startAt, durationMin, ...draft };","const shown = { startAt, durationMin, ...draft, startAt: draft.startAt || startAt };"),
('새 업무가 안 바꾼 길이를 기본값으로',N,"          if (changed.durationMin !== undefined) form.setFieldValue('durationMin', changed.durationMin);\n","          form.setFieldValue('durationMin', changed.durationMin ?? DEFAULT_DURATION);\n"),
('새 업무가 안 바꾼 시각을 기본값으로',N,"          if (changed.startAt !== undefined) form.setFieldValue('startAt', changed.startAt);\n","          form.setFieldValue('startAt', changed.startAt ?? DEFAULT_START);\n"),
('명령이 빈 칸을 undefined로 채움',C,"      update(taskId, schedule),","      update(taskId, { startAt: schedule.startAt, durationMin: schedule.durationMin }),"),
('명령이 시각을 버림',C,"      update(taskId, schedule),","      update(taskId, { durationMin: schedule.durationMin }),"),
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
