S='apps/web/src/features/tasks/task-detail-screen.tsx'
C="  const commitOnLeaving = useEffectEvent(commitTitle);\n"
E="  useEffect(() => () => commitOnLeaving(), []);\n"
IMP="import { useEffect, useEffectEvent, useMemo, useState } from 'react';"
def ev(body): return [(C,"  const commitOnLeaving = useEffectEvent(() => { "+body+" });\n")]
IG="  // biome-ignore lint/correctness/useExhaustiveDependencies: mutant\n"
MUTANTS=[
('떠날 때 저장을 뺌(main)',[(C,''),(E,''),(IMP,"import { useMemo, useState } from 'react';")]),
('첫 화면의 값으로 저장(useEffectEvent 없이)',[(C,''),(E,IG+"  useEffect(() => () => commitTitle(), []);\n"),(IMP,IMP.replace(' useEffectEvent,',''))]),
('그릴 때마다 정리',[(E,"  useEffect(() => () => commitOnLeaving());\n")]),
('초안이 바뀔 때마다 정리',[(E,IG+"  useEffect(() => () => commitOnLeaving(), [titleDraft]);\n")]),
('제목이 바뀔 때마다 정리',[(E,IG+"  useEffect(() => () => commitOnLeaving(), [task.title]);\n")]),
('정리가 아니라 뜰 때',[(E,"  useEffect(() => commitOnLeaving(), []);\n")]),
('업무마다 새 화면(key)을 뺌',[("      key={task.id}\n","")]),
('빈 제목도 보냄',[("title !== '' && title !== task.title","title !== task.title")]),
('되돌린 제목도 보냄',[("(isSaving || title !== startedFrom)","true")]),
('Escape가 안 버림',[("                setTitleDraft(null);\n","")]),
('칸을 나갈 때는 안 함',[("            onBlur={commitTitle}\n","")]),
('떠날 때 규칙 없이 바로 보냄',ev("if (titleDraft) renameTask.mutate({ taskId, title: titleDraft.text.trim() });")),
('저장이 돌면 떠날 때 안 보냄',ev("if (!renameTask.isPending) commitTitle();")),
('실패한 뒤에는 떠날 때 안 보냄',ev("if (!renameTask.isError) commitTitle();")),
('떠날 때 지금 제목과만 견줌',ev("if (titleDraft && titleDraft.text.trim() !== '' && titleDraft.text.trim() !== task.title) renameTask.mutate({ taskId, title: titleDraft.text.trim() });")),
('떠날 때 처음 제목과만 견줌',ev("if (titleDraft && titleDraft.text.trim() !== '' && titleDraft.text.trim() !== titleDraft.startedFrom) renameTask.mutate({ taskId, title: titleDraft.text.trim() });")),
('떠날 때 두 번 부름',[(E,"  useEffect(() => () => { commitOnLeaving(); commitOnLeaving(); }, []);\n")]),
('남이 바꿨으면 떠날 때 안 보냄(R1)',ev("if (titleDraft && !renameTask.isPending && !renameTask.isError && task.title !== titleDraft.startedFrom) return; commitTitle();")),
('남이 바꿨으면 떠날 때 늘 안 보냄',ev("if (titleDraft && task.title !== titleDraft.startedFrom) return; commitTitle();")),
]
