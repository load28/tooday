S='apps/web/src/features/tasks/task-detail-screen.tsx'
TEST='cd apps/web && vitest run src/features/tasks'
MUTANTS=[
('고침을 뺌: 출발점과 안 견줌',S,"next === startedFrom || ",""),
('지금 제목과 안 견줌',S," || next === task.title) {",") {"),
('칸에 들어갈 때 출발점을 안 고침',S,"onFocus={() => setTitleDraft((current) => current && { ...current, startedFrom: task.title })}",""),
('칸에 들어가면 쓴 글을 버림',S,"current && { ...current, startedFrom: task.title }","null"),
('쓸 때마다 출발점을 지금 제목으로',S,"startedFrom: current?.startedFrom ?? task.title","startedFrom: task.title"),
('출발점이 화면이 뜬 때의 제목',S,"startedFrom: current?.startedFrom ?? task.title","startedFrom: openedWith"),
('보낼 때 출발점을 보낸 제목으로',S,"    renameTask.mutate(","    setTitleDraft({ text: submitted, startedFrom: next });\n    renameTask.mutate("),
('보낼 때 쓴 글을 버림',S,"    renameTask.mutate(","    setTitleDraft(null);\n    renameTask.mutate("),
('답이 오면 늘 쓴 글을 버림',S,"current?.text === submitted ? null : current","null"),
('답이 와도 쓴 글을 안 치움',S,"current?.text === submitted ? null : current","current"),
('되돌린 제목으로 나가도 쓴 글을 안 치움',S,"      setTitleDraft(null);\n      return;","      return;"),
('Escape가 쓴 글을 안 버림',S,"                setTitleDraft(null);\n",""),
('빈 제목을 보냄',S,"if (!next || ","if ("),
]
_src=open(S).read()
_new=_src.replace("  const { openDetailSheetAtom } = useTaskDetailSheetStore();","  const [openedWith] = useState(task.title);\n  const { openDetailSheetAtom } = useTaskDetailSheetStore();").replace("current?.startedFrom ?? task.title","current?.startedFrom ?? openedWith")
MUTANTS[5]=(MUTANTS[5][0],S,_src,_new)
