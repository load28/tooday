R='apps/web/src/entities/task/synced-rows.ts'; C='apps/web/src/entities/task/commands.ts'; S='apps/web/src/entities/task/server-cache.ts'
TEST='cd apps/web && bunx --no-install vitest run src/entities/task src/app/task-screens-lost-answer.test.tsx src/app/task-screens-offline.test.tsx --reporter=dot --testTimeout=3000'
MUTANTS=[
('미뤄진 대로 둠',R,"applied === true || !sink ? applied : commitAllRows(sink)","applied"),
('미뤄졌어도 끝난 것으로 봄',R,"applied === true || !sink ? applied : commitAllRows(sink)","true"),
('늘 스냅샷',R,"applied === true || !sink ? applied : commitAllRows(sink)","sink ? commitAllRows(sink) : applied"),
('넣기만 바로',R,"await commitNow(takeOut(","await commit(takeOut("),
('스냅샷이라고 밝히지 않음',R,"target.begin({ snapshot: true })","target.begin()"),
('바뀐 행만 담음',R,"    for (const row of present.values()) target.write({ type: 'insert', value: row });\n    return target.commit()","    return target.commit()"),
('첫 행을 빠뜨림',R,"of present.values()) target","of [...present.values()].slice(1)) target"),
('저장의 답도 스냅샷',R,"if (sink) commit(putNewer(rows));","if (sink) commitNow(putNewer(rows));"),
('만들기의 답을 미룸',C,"await deps.confirmTask(action, task);","deps.confirmSave(action, task);"),
('저장 뒤 붙잡힌 답을 안 보임',C,"      await deps.showSaved();\n",""),
('붙잡힌 것을 늘 스냅샷',R,"await (sink.commit() === true || commitAllRows(sink))","sink.commit(); await commitAllRows(sink)"),
('붙잡힌 것을 스냅샷 안 함',R,"await (sink.commit() === true || commitAllRows(sink))","await sink.commit()"),
('저장의 답을 넣지 않음',S,"      taskRows.applyWithSave([byVersion(task)]);\n",""),
('저장의 답 뒤 다시 읽지 않음',S,"    if (action.resyncs === resyncs) return;","    if (action.resyncs >= 0) return;"),
]
