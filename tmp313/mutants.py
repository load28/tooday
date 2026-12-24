R='apps/web/src/entities/task/synced-rows.ts'; C='apps/web/src/entities/task/commands.ts'; S='apps/web/src/entities/task/server-cache.ts'
NOW="commit(target, writes) === true || commit(target, allRows(), { snapshot: true })"
HELD="if (sink) await commitNow(sink, []);"
MUTANTS=[
('미뤄진 대로 둠',R,NOW,"commit(target, writes)"),
('미뤄졌어도 끝난 것으로 봄',R,NOW,"commit(target, writes) === true || true"),
('늘 스냅샷',R,NOW,"commit(target, writes) && commit(target, allRows(), { snapshot: true })"),
('스냅샷이라고 밝히지 않음',R,NOW,"commit(target, writes) === true || commit(target, allRows())"),
('빈 스냅샷',R,NOW,"commit(target, writes) === true || commit(target, [], { snapshot: true })"),
('바뀐 행만 담은 스냅샷',R,NOW,"commit(target, writes) === true || commit(target, writes, { snapshot: true })"),
('첫 행을 빠뜨림',R,"[...present.values()].map((value)","[...present.values()].slice(1).map((value)"),
('넣기는 미룸',R,"if (sink) await commitChanges(sink, putNewer(rows));","if (sink) await commit(sink, putNewer(rows));"),
('지우기는 미룸',R,"await commitChanges(sink, takeOut(newer.map(({ id }) => id)));","await commit(sink, takeOut(newer.map(({ id }) => id)));"),
('잊기는 미룸',R,"await commitChanges(sink, takeOut(unchanged));","await commit(sink, takeOut(unchanged));"),
('바뀐 것이 없어도 커밋',R,"writes.length === 0 || commitNow(target, writes)","commitNow(target, writes)"),
('저장의 답도 스냅샷',R,"if (sink) commit(sink, putNewer(rows));","if (sink) void commitNow(sink, putNewer(rows));"),
('저장의 답이 옛 것도 넣음',R,"if (sink) commit(sink, putNewer(rows));","if (sink) commit(sink, rows.map(put));"),
('붙잡힌 것을 늘 스냅샷',R,HELD,"if (sink) await commit(sink, allRows(), { snapshot: true });"),
('붙잡힌 것을 스냅샷 안 함',R,HELD,"if (sink) await commit(sink, []);"),
('붙잡힌 것을 안 봄',R,HELD,""),
('만들기의 답을 미룸',C,"await deps.confirmTask(action, task);","deps.confirmSave(action, task);"),
('저장 뒤 붙잡힌 답을 안 보임',C,"      await deps.showSaved();\n",""),
('저장의 답을 넣지 않음',S,"      taskRows.applyWithSave([byVersion(task)]);\n",""),
('저장의 답을 알리지 않음',S,"      taskRows.applyWithSave([byVersion(task)]);\n      noteConfirmed(action, task);","      taskRows.applyWithSave([byVersion(task)]);"),
('만들기의 답을 알리지 않음',S,"      noteConfirmed(action, task);\n      return applied;","      return applied;"),
('답 뒤 다시 읽지 않음',S,"    if (action.resyncs === resyncs) return;","    if (action.resyncs >= 0) return;"),
('답 뒤 늘 다시 읽음',S,"    if (action.resyncs === resyncs) return;\n",""),
]
import subprocess,sys
TEST='cd apps/web && timeout -k 5 150 bunx --no-install vitest run src/entities/task src/app/task-screens-lost-answer.test.tsx src/app/task-screens-offline.test.tsx --exclude "**/tmp313*" --reporter=dot --testTimeout=3000'
k,n=map(int,sys.argv[1].split('/'))
for i,(name,file,old,new) in enumerate(MUTANTS):
    if i%n!=k: continue
    src=open(file).read()
    if src.count(old)!=1: print(f'## 못 찾음({src.count(old)}): {name}',flush=True); continue
    open(file,'w').write(src.replace(old,new))
    try: r=subprocess.run(['bash','-c',TEST],capture_output=True,text=True)
    finally: open(file,'w').write(src)
    out=r.stdout+r.stderr
    bad=sorted({l.strip()[:170] for l in out.splitlines() if ' FAIL ' in l})
    print(f"## {'잡음' if r.returncode else '살아남음'}: {name} | {r.returncode} | {len(bad)} | {' // '.join(bad[:2])}",flush=True)
