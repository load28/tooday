import os
P='apps/web/src/features/projects/new-project-sheet.tsx'; S='apps/web/src/shared/submit-once.ts'
H="  const submitOnce = useSubmitOnce(APP_ERROR_CODES.PROJECT_NOT_FOUND);\n"
src=open(P).read()
def hoist(path,s):
    if path!=P: return s
    for a,b in [(H,''),('NewProjectSheetProps) {\n  const t = useT();\n','NewProjectSheetProps) {\n'+H+'  const t = useT();\n'),
      ('<NewProjectForm onCreated={onCreated} />','<NewProjectForm onCreated={onCreated} submitOnce={submitOnce} />'),
      ('function NewProjectForm({ onCreated }: { onCreated: (project: Project) => void })','function NewProjectForm({ onCreated, submitOnce }: { onCreated: (project: Project) => void; submitOnce: ReturnType<typeof useSubmitOnce> })')]:
        assert s.count(a)==1,a; s=s.replace(a,b)
    return s
import sys; sys.path.insert(0,'tmp277'); from mutlib import run
C='cd apps/web && NO_COLOR=1 node_modules/.bin/vitest run src/app/task-screens-lost-answer.test.tsx'
run(os.getcwd(),[('시트로 올림 (S1)',P,'submitOnce={submitOnce} />','submitOnce={submitOnce}  />')],C,setup=hoist)
run(os.getcwd(),[('모든 폼이 함께 기억',S,'  const unsettledIds = new Map<string, string>();\n','  const unsettledIds: Map<string, string> = ((globalThis as never as { u: never }).u ??= new Map() as never);\n')],C)
