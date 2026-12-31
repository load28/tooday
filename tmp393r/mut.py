import subprocess,sys,re
S='apps/web/src/features/tasks/task-detail-screen.tsx'
src=open('tmp393r/devmut.py').read()
ns={}; exec(src[src.index("T="):src.index("k=int")],ns); DEV=[('개발',*m) for m in ns['M']]
T,D,C=ns['T'],ns['D'],ns['C']
ON="setTitleDraft((current) => ({ text, startedFrom: current?.startedFrom ?? task.title }));"
R=[
('저장 중이면 무엇이든 초안을 남김',"const isBeingSaved = isSaving && title === task.title","const isBeingSaved = isSaving"),
('저장 중을 "보낸 적 있음"으로',"renameTask.isPending","!renameTask.isIdle"),
('저장 중을 "실패하지 않음"으로',"renameTask.isPending","!renameTask.isError"),
('초안을 치울 때 빈칸을 무시','current?.text === title','current?.text.trim() === title'),
('성공이 버린 초안을 되살림',"current && { ...current, startedFrom: title }","({ text: current?.text ?? title, startedFrom: title })"),
('성공하면 시작을 쓴 글로',"current && { ...current, startedFrom: title }","current && { ...current, startedFrom: current.text }"),
('저장 중 그대로 나가면 시작을 저장 중인 제목으로',D,"    setTitleDraft(isEdited || isBeingSaved ? { text: title, startedFrom: isBeingSaved ? title : startedFrom } : null);"),
('Escape가 초안을 처음 제목으로 남김',"                setTitleDraft(null);\n","                setTitleDraft((current) => current && { ...current, text: current.startedFrom });\n"),
('비운 칸에 지금 제목을 보임',"titleDraft?.text ?? task.title","titleDraft?.text || task.title"),
('Escape 뒤에도 칸이 나갈 때 보냄(초안 대신 글만 비움)',"                setTitleDraft(null);\n","                setTitleDraft((current) => current && { ...current, text: '' });\n"),
('초안에 글만 담음',ON,"setTitleDraft({ text });"),
('초안을 글자로 비움',"setTitleDraft((current) => (current?.text === title ? null : current))","setTitleDraft((current) => (current === title ? null : current))"),
('mutate로 부름',"      .mutateAsync(","      .mutate("),
('시작을 저장하는 동안에도 견주되 되돌림만 허용',"(isSaving || title !== startedFrom)","(title !== startedFrom || task.title !== startedFrom)"),
]
M=DEV+[('리뷰',*m) for m in R]
k,n=int(sys.argv[1]),int(sys.argv[2])
if len(sys.argv)>3: M=[m for m in M if m[1] in ('저장 중이면 무엇이든 초안을 남김','초안을 치울 때 빈칸을 무시','저장 중 그대로 나가면 시작을 저장 중인 제목으로','Escape가 초안을 처음 제목으로 남김','비운 칸에 지금 제목을 보임')]
for who,name,o,w,*more in M[k::n]:
    s=open(S).read(); m=s; bad=False
    for x,y in [(o,w),*more]:
        if m.count(x)!=1: print('## 못 찾음',name,m.count(x)); bad=True; break
        m=m.replace(x,y)
    if bad: continue
    open(S,'w').write(m)
    c=subprocess.run('cd apps/web && tsc --noEmit',shell=True,capture_output=True,text=True)
    e=[l for l in c.stdout.splitlines() if 'error TS' in l]
    r=subprocess.run('cd apps/web && timeout 300 ./node_modules/.bin/vitest run src/features/tasks/task-detail-screen.test.tsx',shell=True,capture_output=True,text=True)
    out=r.stdout+r.stderr
    f=sorted({re.sub(r'\s+',' ',l.split(' > ')[-1].strip())[:60] for l in out.splitlines() if ' FAIL ' in l})
    print(f"## {who} | {name} | 타입 {'오류' if c.returncode else '통과'} {e[0].split('error ')[1][:70] if e else ''} | 테스트 {'잡음' if r.returncode else '살아남음'} {len(f)}{' 처리 안 된 오류' if 'Unhandled' in out else ''} | {' // '.join(f[:2])}",flush=True)
    open(S,'w').write(s)
