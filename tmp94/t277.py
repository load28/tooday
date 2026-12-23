import os,sys; sys.path.insert(0,os.path.dirname(__file__)); from mutlib import run
S='apps/web/src/shared/submission-ids.ts'; T='apps/web/src/features/tasks/new-task-screen.tsx'; P='apps/web/src/features/projects/new-project-sheet.tsx'
items=[('늘 새 id',S,'unsettled.get(key) ?? crypto.randomUUID()','crypto.randomUUID()'),('내용을 안 봄',S,'JSON.stringify(content)',"''"),
('성공해도 안 버림',S,'      settle();\n      return result;','      return result;'),('지워졌다는 답에 안 버림',S,'if (hasAppErrorCode(error, spentCode)) settle();',''),
('모든 오류에 버림',S,'if (hasAppErrorCode(error, spentCode)) settle();','settle();'),('늦은 앞 요청이 버림',S,'if (unsettled.get(key) === id) unsettled.delete(key)','unsettled.delete(key)'),
('오류를 삼킴',S,'      throw error;\n','      return undefined as never;\n'),
('마지막 내용만 기억',S,'    unsettled.set(key, id);','    unsettled.clear();\n    unsettled.set(key, id);'),
('렌더마다 새로',S,'const [submit] = useState(() => createSubmissionIds(spentCode));\n  return submit;','return createSubmissionIds(spentCode);'),
('업무 폼만 옛 방식',T,'await submitOnce(toCreateTaskRequest(value), createTask.mutateAsync)','await createTask.mutateAsync({ ...toCreateTaskRequest(value), id: crypto.randomUUID() })'),
('프로젝트 폼만 옛 방식',P,'await submitOnce(toCreateProjectRequest(value), createProject.mutateAsync)','await createProject.mutateAsync({ ...toCreateProjectRequest(value), id: crypto.randomUUID() })'),
('업무 폼의 코드가 틀림',T,'useSubmissionIds(APP_ERROR_CODES.TASK_NOT_FOUND)','useSubmissionIds(APP_ERROR_CODES.PROJECT_NOT_FOUND)'),
('프로젝트 폼의 코드가 틀림',P,'useSubmissionIds(APP_ERROR_CODES.PROJECT_NOT_FOUND)','useSubmissionIds(APP_ERROR_CODES.TASK_NOT_FOUND)'),
]
run(os.getcwd(),items,'cd apps/web && NO_COLOR=1 node_modules/.bin/vitest run src/shared/submission-ids.test.ts src/app/task-screens-lost-answer.test.tsx',workers=1)
