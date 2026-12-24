R='apps/web/src/entities/task/synced-rows.ts'; C='apps/web/src/entities/task/commands.ts'
TEST='cd apps/web && bunx --no-install vitest run src/entities/task src/app/task-screens-lost-answer.test.tsx src/app/task-screens-offline.test.tsx --reporter=dot'
MUTANTS=[
('미뤄진 대로 둠',R,"sink.commit() === true || commitDuringSave(sink)","sink.commit()"),
('미뤄졌어도 끝난 것으로 봄',R,"sink.commit() === true || commitDuringSave(sink)","(sink.commit(), true)"),
('늘 스냅샷',R,"sink.commit() === true || commitDuringSave(sink)","(sink.commit(), commitDuringSave(sink))"),
('스냅샷이라고 밝히지 않음',R,"target.begin({ snapshot: true })","target.begin()"),
('바뀐 행만 담음',R,"for (const row of present.values()) target.write({ type: 'insert', value: row });\n    return target.commit()","return target.commit()"),
('첫 행을 빠뜨림',R,"of present.values()) target","of [...present.values()].slice(1)) target"),
('저장의 답을 넣지 않음',C,"await deps.confirmTask(action, task);\n        },","void task;\n        },"),
]
