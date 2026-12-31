import subprocess,sys
S='apps/web/src/features/tasks/task-detail-screen.tsx'
T="        () => setTitleDraft((current) => current && { ...current, startedFrom: title }),\n"
D="    setTitleDraft(isEdited || isBeingSaved ? { text: title, startedFrom } : null);"
C="current?.text === title ? null : current"
M=[
('시작과 안 견줌'," && (isSaving || title !== startedFrom)",""),
('저장 중에도 시작과 견줌',"(isSaving || title !== startedFrom)","title !== startedFrom"),
('지금 제목과 안 견줌'," && title !== task.title &&"," &&"),
('빈 제목을 보냄',"title !== '' && ",""),
('저장 중 그대로 나가면 초안을 버림',"isEdited || isBeingSaved ?","isEdited ?"),
('저장 중이 아니어도 그대로 둠',"const isBeingSaved = isSaving && title","const isBeingSaved = title"),
('보낼 때 초안을 버림',D,"    setTitleDraft(isBeingSaved ? { text: title, startedFrom } : null);"),
('나갈 때 빈칸을 안 뗌',"? { text: title, startedFrom }","? titleDraft"),
('빈칸을 안 떼고 견줌',"titleDraft.text.trim()","titleDraft.text"),
('성공해도 시작을 안 옮김',T,"        () => {},\n"),
('실패해도 시작을 옮김',"        () => {},\n","        () => setTitleDraft((current) => current && { ...current, startedFrom: title }),\n"),
('실패하면 초안을 버림',"        () => {},\n","        () => setTitleDraft(null),\n"),
('보낼 때 시작을 보낸 제목으로',D,"    setTitleDraft(isEdited || isBeingSaved ? { text: title, startedFrom: title } : null);"),
('시작을 마지막 저장만 옮김(콜백으로)',T,"        () => {},\n",(C,"current?.text === title ? null : current && { ...current, startedFrom: title }")),
('성공하면 늘 초안을 버림',C,"null"),
('성공해도 초안을 안 치움',C,"current"),
('앞 저장의 성공도 초안을 치움',"current && { ...current, startedFrom: title }","current?.text === title ? null : current && { ...current, startedFrom: title }"),
('거절을 처리하지 않음',"        () => {},\n",""),
('쓸 때마다 시작을 지금 제목으로',"startedFrom: current?.startedFrom ?? task.title","startedFrom: task.title"),
('시작이 화면이 뜬 때의 제목',"startedFrom: current?.startedFrom ?? task.title","startedFrom: current?.startedFrom ?? openedWith",("  const { openDetailSheetAtom }","  const [openedWith] = useState(task.title);\n  const { openDetailSheetAtom }")),
('다른 업무와 상태를 나눠 씀',"      key={task.id}\n",""),
('Escape가 안 버림',"                setTitleDraft(null);\n",""),
('Enter가 칸을 안 나감',"              if (event.key === 'Enter') event.currentTarget.blur();\n",""),
('조합 중 Enter는 안 나감',"if (event.key === 'Enter')","if (event.key === 'Enter' && !event.nativeEvent.isComposing)"),
]
k=int(sys.argv[1])
for n,o,w,*more in M[k::6]:
    s=open(S).read(); m=s; bad=False
    for x,y in [(o,w),*more]:
        if m.count(x)!=1: print('## 못 찾음',n,m.count(x)); bad=True; break
        m=m.replace(x,y)
    if bad: continue
    open(S,'w').write(m)
    r=subprocess.run('cd apps/web && timeout 300 ./node_modules/.bin/vitest run src/features/tasks/task-detail-screen.test.tsx',shell=True,capture_output=True,text=True)
    f=sorted({l.split(' > ')[-1].strip()[:46] for l in (r.stdout+r.stderr).splitlines() if ' FAIL ' in l})
    u=' (처리 안 된 오류)' if 'Unhandled' in r.stdout+r.stderr else ''
    print(f"## {'잡음' if r.returncode else '살아남음'}: {n} | {len(f)}{u} | {' // '.join(f[:3])}",flush=True)
    open(S,'w').write(s)
