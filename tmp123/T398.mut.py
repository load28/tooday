S='apps/web/src/features/tasks/task-detail-screen.tsx'
TEST='''cd apps/web; tsc --noEmit -p . >/tmp/ts 2>&1 || { echo "(fail) TYPE tsc"; head -2 /tmp/ts; exit 1; }; vitest run src/features/tasks/task-detail-screen.test.tsx src/app/task-detail-delete.test.tsx 2>&1'''
E="  useEffect(() => () => commitOnLeaving(), []);"
MUTANTS=[
('떠날 때 저장을 뺌(main)',S,E,"  useEffect(() => () => void commitOnLeaving, []);"),
('첫 화면의 값으로 저장(useEffectEvent 없이)',S,("const commitOnLeaving = useEffectEvent(commitTitle);\n"+E,"void useEffectEvent;\n  const commitOnLeaving = commitTitle;\n  // biome-ignore lint/correctness/useExhaustiveDependencies: mutant\n"+E),None),
('그릴 때마다 저장(목록 없음)',S,E,"  useEffect(() => () => commitOnLeaving());"),
('정리가 아니라 뜰 때',S,E,"  useEffect(() => commitOnLeaving(), []);"),
('업무마다 새 화면(key)을 뺌',S,"      key={task.id}\n",""),
('빈 제목도 보냄',S,"title !== '' && title !== task.title","title !== task.title"),
('되돌린 제목도 보냄',S,"(isSaving || title !== startedFrom)","true"),
('도는 저장을 다시 보냄',S,"title !== '' && title !== task.title &&","title !== '' &&"),
('Escape가 안 버림',S,("                setTitleDraft(null);\n",""),None),
('떠날 때만 저장(칸을 나갈 때는 안 함)',S,"            onBlur={commitTitle}\n",""),
('떠날 때 되돌림 확인 없이 바로 보냄',S,"useEffectEvent(commitTitle)","useEffectEvent(() => { if (titleDraft) renameTask.mutate({ taskId, title: titleDraft.text.trim() }); })"),
]

MUTANTS=[m for m in MUTANTS if '첫 화면' in m[0]]
