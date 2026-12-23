import subprocess,re
S='apps/web/src/shared/submit-once.ts';C='apps/web/src/entities/task/commands.ts';T='apps/web/src/features/tasks/new-task-screen.tsx';P='apps/web/src/features/projects/new-project-sheet.tsx'
code="if (hasAppErrorCode(error, spentIdCode)) settle();"
hoistP=[(P,"      <NewProjectForm onCreated={onCreated} />","      <NewProjectForm onCreated={onCreated} submitOnce={submitOnce} />"),
 (P,"export function NewProjectSheet({ open, onClose, onCreated }: NewProjectSheetProps) {\n","export function NewProjectSheet({ open, onClose, onCreated }: NewProjectSheetProps) {\n  const submitOnce = useSubmitOnce(APP_ERROR_CODES.PROJECT_NOT_FOUND);\n"),
 (P,"function NewProjectForm({ onCreated }: { onCreated: (project: Project) => void }) {","function NewProjectForm({ onCreated, submitOnce }: { onCreated: (project: Project) => void; submitOnce: ReturnType<typeof useSubmitOnce> }) {"),
 (P,"  const createProject = useTaskAction('createProject');\n  const submitOnce = useSubmitOnce(APP_ERROR_CODES.PROJECT_NOT_FOUND);\n","  const createProject = useTaskAction('createProject');\n")]
items=[
('404면 모두 버림',[(S,code,"if ((error as { data?: { httpStatus?: number } })?.data?.httpStatus === 404) settle();")]),
('4xx면 버림',[(S,code,"if (((error as { data?: { httpStatus?: number } })?.data?.httpStatus ?? 500) < 500) settle();")]),
('404 코드 둘 다 버림',[(S,code,"if (hasAppErrorCode(error, 'TASK_NOT_FOUND') || hasAppErrorCode(error, 'PROJECT_NOT_FOUND')) settle();")]),
('서버가 답한 오류면 버림(5xx 포함)',[(S,code,"if ((error as { data?: unknown })?.data) settle();")]),
('401만 더 버림',[(S,code,code+"\n      if ((error as { data?: { httpStatus?: number } })?.data?.httpStatus === 401) settle();")]),
('코드 없는 400만 더 버림',[(S,code,code+"\n      if ((error as { data?: { httpStatus?: number } })?.data?.httpStatus === 400) settle();")]),
('실패했을 때만 기억(보내는 동안 비어 있음)',[(S,"    unsettledIds.set(key, id);\n",""),(S,"      throw error;","      else unsettledIds.set(key, id);\n      throw error;")]),
('두 번째 실패에서 버림',[(S,"    const settle",  "    const again = unsettledIds.has(key);\n    const settle"),(S,"    unsettledIds.set(key, id);\n    const again = unsettledIds.has(key);","    const again = unsettledIds.has(key);\n    unsettledIds.set(key, id);"),(S,code,"if (again || hasAppErrorCode(error, spentIdCode)) settle();")]),
('최근 하나만 기억',[(S,"    unsettledIds.set(key, id);\n","    if (!unsettledIds.has(key)) unsettledIds.clear();\n    unsettledIds.set(key, id);\n")]),
('성공을 보내기 직후로',[(S,"      const result = await send({ ...content, id });\n      settle();","      const sending = send({ ...content, id });\n      settle();\n      const result = await sending;")]),
('내용의 값을 문자열로 이어 견줌',[(S,"JSON.stringify(content)","Object.values(content).join('')")]),
('업무: 앞 공백만 뗌',[(T,"title: title.trim()","title: title.trimStart()")]),
('업무: 공백 안 뗀 값으로 견주고 명령에서 뗌',[(T,"submitOnce(toCreateTaskRequest(value), createTask.mutateAsync)","submitOnce({ ...toCreateTaskRequest(value), title: value.title }, (r) => createTask.mutateAsync({ ...r, title: r.title.trim() }))")]),
('업무: 기간을 견주지 않음',[(T,"submitOnce(toCreateTaskRequest(value), createTask.mutateAsync)","submitOnce({ ...toCreateTaskRequest(value), durationMin: 30 }, (r) => createTask.mutateAsync({ ...r, durationMin: value.durationMin }))")]),
('프로젝트: 색을 견주지 않음',[(P,"submitOnce(toCreateProjectRequest(value), createProject.mutateAsync)","submitOnce({ ...toCreateProjectRequest(value), color: 'blue' as const }, (r) => createProject.mutateAsync({ ...r, color: value.color }))")]),
('업무: 저절로 한 번 더',[(T,"          await submitOnce(toCreateTaskRequest(value), createTask.mutateAsync);","          const again = () => submitOnce(toCreateTaskRequest(value), createTask.mutateAsync);\n          await again().catch((error) => (hasAppErrorCode(error, APP_ERROR_CODES.TASK_NOT_FOUND) ? again() : Promise.reject(error)));")]),
('업무: 성공 뒤 이동 실패를 삼킴(대조, 관계없음)',[(T,"await navigate({ to: '/today' });","void navigate({ to: '/today' });")]),
('프로젝트: 기억을 시트로 올림(닫았다 열어도 남음)',hoistP),
('명령: 업무 id를 앞에 덮음',[(C,"transport.create(input, signal)","transport.create({ ...input, id: crypto.randomUUID() }, signal)")]),
('명령: 답의 id가 다르면 성공으로 안 봄(대조)',[(C,"await deps.confirmTask(task);","if (task.id === input.id) await deps.confirmTask(task);")]),
('명령: 답을 화면에 안 넣음',[(C,"        await deps.confirmTask(task);\n        return task;\n      }),\n    createProject","        return task;\n      }),\n    createProject")]),
]
cmd="cd apps/web && NO_COLOR=1 node_modules/.bin/vitest run src/shared/submit-once.test.ts src/app/task-screens-lost-answer.test.tsx src/app/tmp-reopen.test.tsx"
for name,edits in [i for i in items if "시트" in i[0]]:
    files={}
    bad=None
    for f,a,b in edits:
        s=files.get(f) or open(f).read()
        if s.count(a)!=1: bad=(f,a,s.count(a));break
        files[f]=s.replace(a,b)
    if bad: print('오류',name,bad,flush=True);continue
    old={f:open(f).read() for f in files}
    for f,s in files.items(): open(f,'w').write(s)
    r=subprocess.run(cmd,shell=True,capture_output=True,text=True)
    out=r.stdout+r.stderr
    fails=sorted({l.strip()[:150] for l in out.splitlines() if ' FAIL ' in l or l.strip().startswith('FAIL')})
    print('잡음' if r.returncode else '살음',name,'|',len(fails),'|',fails[:2],flush=True)
    for f,s in old.items(): open(f,'w').write(s)
