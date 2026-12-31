import subprocess,sys
S='apps/web/src/features/tasks/task-detail-screen.tsx'
M=[
('출발점과 안 견줌',"title === startedFrom || ",""),
('지금 제목과 안 견줌'," || title === task.title) {",") {"),
('보낼 때 출발점을 안 옮김',"    setTitleDraft({ text, startedFrom: title });\n",""),
('실패해도 출발점을 안 되돌림',"        onError: () => setTitleDraft((current) => current && { ...current, startedFrom }),\n",""),
('실패하면 지금 제목을 출발점으로',"current && { ...current, startedFrom }","current && { ...current, startedFrom: task.title }"),
('실패하면 쓴 글을 버림',"current && { ...current, startedFrom }","null"),
('실패하면 보낸 글로 되돌림',"current && { ...current, startedFrom }","current && { text, startedFrom }"),
('보낼 때 쓴 글을 버림',"    setTitleDraft({ text, startedFrom: title });\n","    setTitleDraft(null);\n"),
('답이 오면 늘 쓴 글을 버림',"current?.text === text ? null : current","null"),
('답이 와도 쓴 글을 안 치움',"current?.text === text ? null : current","current"),
('되돌린 제목으로 나가도 안 치움',"      setTitleDraft(null);\n      return;","      return;"),
('Escape가 안 버림',"                setTitleDraft(null);\n",""),
('빈 제목을 보냄',"if (!title || ","if ("),
('쓸 때마다 출발점을 지금 제목으로',"startedFrom: current?.startedFrom ?? task.title","startedFrom: task.title"),
('출발점이 화면이 뜬 때의 제목',None,None),
('빈칸을 안 떼고 견줌',"title === startedFrom","text === startedFrom"),
('Enter가 칸을 안 나감',"              if (event.key === 'Enter') event.currentTarget.blur();\n",""),
('이어 쓴 글을 실패가 지움',"current && { ...current, startedFrom }","(current?.text === text ? { ...current, startedFrom } : null)"),
('조합 중 Enter는 안 나감',"if (event.key === 'Enter')","if (event.key === 'Enter' && !event.nativeEvent.isComposing)"),
('다시 들어가면 출발점을 지금 제목으로(시안의 onFocus)',"            onBlur={commitTitle}","            onFocus={() => setTitleDraft((current) => current && { ...current, startedFrom: task.title })}\n            onBlur={commitTitle}"),
]
k=int(sys.argv[1])
for n,o,w in M[k::4]:
    s=open(S).read()
    if o is None:
        m=s.replace("startedFrom: current?.startedFrom ?? task.title","startedFrom: current?.startedFrom ?? openedWith").replace("  const { openDetailSheetAtom }","  const [openedWith] = useState(task.title);\n  const { openDetailSheetAtom }",1)
    else:
        if s.count(o)!=1: print('## 못 찾음',n,s.count(o)); continue
        m=s.replace(o,w)
    open(S,'w').write(m)
    r=subprocess.run('cd apps/web && timeout 300 ./node_modules/.bin/vitest run src/features/tasks/task-detail-screen.test.tsx || exit 1',shell=True,capture_output=True,text=True)
    bad=sorted({l.strip()[-70:] for l in (r.stdout+r.stderr).splitlines() if ' FAIL ' in l})
    print(f"## {'잡음' if r.returncode else '살아남음'}: {n} | {len(bad)} | {' // '.join(bad[:4])}",flush=True)
    open(S,'w').write(s)
