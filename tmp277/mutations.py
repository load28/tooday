import os,sys; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__))); from mutlib import run
S='apps/web/src/shared/submit-once.ts'; T='apps/web/src/features/tasks/new-task-screen.tsx'; P='apps/web/src/features/projects/new-project-sheet.tsx'; C='apps/web/src/entities/task/commands.ts'; R='apps/web/src/entities/task/ports.ts'
K='const key = JSON.stringify(content);'; ST='if (hasAppErrorCode(error, spentIdCode)) settle();'
G='const id = unsettledIds.get(key) ?? crypto.randomUUID();'
HT='await submitOnce(toCreateTaskRequest(value), createTask.mutateAsync)'; HP='await submitOnce(toCreateProjectRequest(value), createProject.mutateAsync)'
def skip(f): return f"const key = JSON.stringify(content, (name, value) => (name === '{f}' ? undefined : value));"
items=[
('늘 새 id',S,G,'const id = crypto.randomUUID();'),
('내용을 안 봄',S,K,"const key = '';"),
*[(f'{f}을 안 견줌',S,K,skip(f)) for f in ('title','projectId','date','startAt','durationMin','name','color')],
('성공해도 안 버림',S,'      settle();\n      return result;','      return result;'),
('지워졌다는 답에 안 버림',S,ST,''),
('모든 오류에 버림',S,ST,'settle();'),
('지워졌다는 답에 저절로 다시',S,ST,'if (hasAppErrorCode(error, spentIdCode)) {\n        settle();\n        return send({ ...content, id: crypto.randomUUID() });\n      }'),
('늦은 앞 요청이 버림',S,'if (unsettledIds.get(key) === id) unsettledIds.delete(key)','unsettledIds.delete(key)'),
('성공하면 모두 버림',S,'      settle();\n      return result;','      unsettledIds.clear();\n      return result;'),
('오류를 삼킴',S,'      throw error;\n','      return undefined as never;\n'),
('답을 안 돌려줌',S,'return result;','return undefined as never;'),
('마지막 내용만 기억',S,'    unsettledIds.set(key, id);','    unsettledIds.clear();\n    unsettledIds.set(key, id);'),
('보내기 전에 버림',S,'      const result = await send','      settle();\n      const result = await send'),
('렌더마다 새로',S,'const [submitOnce] = useState(() => createSubmitOnce(spentIdCode));\n  return submitOnce;','return createSubmitOnce(spentIdCode);'),
('모든 폼이 함께 기억',S,'  const unsettledIds = new Map<string, string>();\n','  const unsettledIds: Map<string, string> = ((globalThis as never as { u: never }).u ??= new Map() as never);\n'),
('업무 폼만 옛 방식',T,HT,'await createTask.mutateAsync({ ...toCreateTaskRequest(value), id: crypto.randomUUID() })'),
('프로젝트 폼만 옛 방식',P,HP,'await createProject.mutateAsync({ ...toCreateProjectRequest(value), id: crypto.randomUUID() })'),
('업무 폼의 코드가 틀림',T,'useSubmitOnce(APP_ERROR_CODES.TASK_NOT_FOUND)','useSubmitOnce(APP_ERROR_CODES.PROJECT_NOT_FOUND)'),
('프로젝트 폼의 코드가 틀림',P,'useSubmitOnce(APP_ERROR_CODES.PROJECT_NOT_FOUND)','useSubmitOnce(APP_ERROR_CODES.TASK_NOT_FOUND)'),
('업무를 화면 값 그대로 견줌',T,HT,'await submitOnce(value, ({ id }) => createTask.mutateAsync({ ...toCreateTaskRequest(value), id }))'),
('프로젝트를 화면 값 그대로 견줌',P,HP,'await submitOnce(value, ({ id }) => createProject.mutateAsync({ ...toCreateProjectRequest(value), id }))'),
('업무 명령이 id를 새로 만듦',C,'transport.create(input, signal)','transport.create({ ...input, id: crypto.randomUUID() }, signal)'),
('프로젝트 명령이 id를 새로 만듦',C,'transport.createProject(input, signal)','transport.createProject({ ...input, id: crypto.randomUUID() }, signal)'),
]
part=sys.argv[1]
if part!='types': n=int(part); run(os.getcwd(),items[n::3],'cd apps/web && NO_COLOR=1 node_modules/.bin/vitest run src/shared/submit-once.test.ts src/app/task-screens-lost-answer.test.tsx',workers=2)
types=[
('업무 폼이 id를 빠뜨림',T,HT,'await createTask.mutateAsync(toCreateTaskRequest(value))'),
('프로젝트 폼이 id를 빠뜨림',P,HP,'await createProject.mutateAsync(toCreateProjectRequest(value))'),
('업무 명령이 id를 빠뜨림',C,'transport.create(input, signal)','transport.create({ ...input, id: undefined }, signal)'),
('프로젝트 명령이 id를 빠뜨림',C,'transport.createProject(input, signal)','transport.createProject({ ...input, id: undefined }, signal)'),
]
if part=='types': run(os.getcwd(),types+[('바꾸지 않음(살아야 함)',T,HT,HT)],'cd apps/web && ../../node_modules/.bin/tsc --noEmit',workers=2)
