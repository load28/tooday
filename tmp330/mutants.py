import subprocess,sys,os,glob,re
R='apps/web/src/entities/task/synced-rows.ts'; C='apps/web/src/entities/task/commands.ts'; S='apps/web/src/entities/task/server-cache.ts'
DB=os.path.realpath('apps/web/node_modules/@tanstack/react-db')+'/../db/dist'
L='LIB'
M=[
('LIB 스냅샷 뒤 낙관적 값을 안 얹음',L,'RE',''),
('LIB 스냅샷이 앞의 붙잡힌 커밋을 두고 감',L,'RE2',''),
('스냅샷을 먼저, 바뀐 행은 뒤에',R,"commit(target, writes) === true || commit(target, allRows(), { snapshot: true })","commit(target, allRows(), { snapshot: true }) && commit(target, writes)"),
('붙잡힌 것이 없을 때만 스냅샷',R,"commit(target, writes) === true || commit(target, allRows(), { snapshot: true })","commit(target, writes) !== true || commit(target, allRows(), { snapshot: true })"),
('바뀐 행은 안 넣고 스냅샷만',R,"commit(target, writes) === true || commit(target, allRows(), { snapshot: true })","commit(target, allRows(), { snapshot: true })"),
('스냅샷 뒤에도 안 기다림(둘째 영수증 버림)',R,"return commit(target, writes) === true || commit(target, allRows(), { snapshot: true });","const first = commit(target, writes); if (first !== true) commit(target, allRows(), { snapshot: true }); return first;"),
('마지막 행을 빠뜨림',R,"[...present.values()].map((value)","[...present.values()].slice(0, -1).map((value)"),
('remove가 표식을 안 남김',R,"      for (const { id, stamp } of newer) stamps.set(id, stamp);\n",""),
('forget이 표식을 남김',R,"      for (const id of unchanged) stamps.delete(id);\n",""),
('forget이 바뀐 것도 뺌',R,"refs.filter(isUnchanged)","refs.filter(({ id }) => present.has(id))"),
('같은 버전도 새 것',R,"stamp > (stamps.get(id) ?? -1)","stamp >= (stamps.get(id) ?? -1)"),
('저장 답: 기억만 하고 안 넣음',R,"if (sink) commit(sink, putNewer(rows));","if (sink) putNewer(rows);"),
('저장 답: 옛 값으로 덮음',R,"if (sink) commit(sink, putNewer(rows));","if (sink) commit(sink, rows.map(put));"),
('showHeld가 처음 한 번 스냅샷만 안 기다림',C,"      await deps.showSaved();","      void deps.showSaved();"),
('showSaved를 settled 앞에',C,"      await transaction.when('settled');\n      await deps.showSaved();","      await deps.showSaved();\n      await transaction.when('settled');"),
('showSaved를 답 안에서(저장이 끝나기 전)',C,"          deps.confirmSave(action, task);\n        },","          deps.confirmSave(action, task);\n          await deps.showSaved();\n        },"),
('저장도 confirmTask로 기다림',C,"          deps.confirmSave(action, task);","          await deps.confirmTask(action, task);"),
('저장도 confirmTask로 안 기다림(main)',C,"          deps.confirmSave(action, task);","          void deps.confirmTask(action, task);"),
('만들기가 안 기다림',C,"        await deps.confirmTask(action, task);","        void deps.confirmTask(action, task);"),
('만들기 confirmSave 뒤 showSaved',C,"        await deps.confirmTask(action, task);","        deps.confirmSave(action, task);\n        await deps.showSaved();"),
('델타 지움을 안 기다림',S,"    await taskRows.remove(changes.filter","    void taskRows.remove(changes.filter"),
('델타를 넣기 전에 커서',S,"    await applyTaskChanges(delta.tasks);\n    await applyProjectChanges(delta.projects);","    void Promise.resolve().then(() => applyTaskChanges(delta.tasks)).then(() => applyProjectChanges(delta.projects));"),
('델타의 업무를 5ms 뒤에 넣고 커서 먼저',S,"    await applyTaskChanges(delta.tasks);\n","    setTimeout(() => void applyTaskChanges(delta.tasks), 5);\n"),
('델타의 업무를 안 기다림',S,"    await applyTaskChanges(delta.tasks);\n","    void applyTaskChanges(delta.tasks);\n"),
('델타 적용이 던져도 커서 전진',S,"    await applyTaskChanges(delta.tasks);\n","    await applyTaskChanges(delta.tasks).catch(() => {});\n"),
('noteConfirmed에서 집계를 안 알림',S,"    aggregates.reportTask(task);\n    if (action.resyncs","    if (action.resyncs"),
('다시 읽을 것만 적고 당기지 않음',S,"    overtaken.add(action);\n    feed.pullOrRetry();","    overtaken.add(action);"),
('LIB 스냅샷도 저장을 기다림',L,"!hasPersistingTransaction || hasTruncateSync","!hasPersistingTransaction"),

('LIB 붙잡힌 커밋도 true라고 답함',L,"return withAcceptedReceipt(pendingTransaction.applied.promise, true)","return true"),
('LIB 스냅샷이 구독의 범위를 다시 묻지 않음',L,"this._events.emit(`truncate`","void (`truncate`"),
]
TEST='cd apps/web && timeout -k 5 170 bunx --no-install vitest run src/entities/task src/app/task-screens-lost-answer.test.tsx src/app/task-screens-offline.test.tsx --reporter=dot --testTimeout=3000'
k,n=map(int,sys.argv[1].split('/'))
def lib(old,new):
    done={}
    for f in glob.glob(DB+'/**/*.*js',recursive=True):
        s=open(f).read()
        if old=='RE': t=re.sub(r'(isCommittingSyncTransactions\s*=\s*(?:false|!1)[;,]\s*)((?:/\*.*?\*/|//[^\n]*\n|\s)*)this\.\w+\(\)',r'\1void 0',s)
        elif old=='RE2': t=s.replace('this.pendingSyncedTransactions = uncommittedSyncedTransactions','this.pendingSyncedTransactions = uncommittedSyncedTransactions; if (hasPersistingTransaction) for (let q = committedSyncedTransactions.length - 2; q >= 0; q--) { if (!committedSyncedTransactions[q].truncate) this.pendingSyncedTransactions.unshift(...committedSyncedTransactions.splice(q, 1)); }')
        else: t=s.replace(old,new) if old in s else s.replace(old.replace('`','"'),new.replace('`','"'))
        if t!=s: done[f]=s; os.unlink(f); open(f,'w').write(t)
    return done
M=[m for m in M if (m[1]==L)==(sys.argv[2]=='lib') and (sys.argv[2] not in ('main','void') or m[0] in ('델타 적용이 던져도 커서 전진','델타 지움을 안 기다림','델타의 업무를 안 기다림'))]
for i,(name,file,old,new) in enumerate(M):
    if i%n!=k: continue
    if file==L:
        saved=lib(old,new)
        if not saved: print(f'## 못 찾음(lib): {name}',flush=True); continue
    else:
        src=open(file).read()
        if src.count(old)!=1: print(f'## 못 찾음({src.count(old)}): {name}',flush=True); continue
        saved={file:src}; open(file,'w').write(src.replace(old,new))
    try: r=subprocess.run(['bash','-c',TEST],capture_output=True,text=True)
    finally:
        for f,s in saved.items(): open(f,'w').write(s)
    o=r.stdout+r.stderr
    bad=sorted({l.strip()[:150] for l in o.splitlines() if ' FAIL ' in l}); t13=[b for b in bad if 'T313' in b]
    print(f"## {'잡음' if r.returncode else '살아남음'}: {name} | {r.returncode} | 실패 {len(bad)} (T313 {len(t13)}) | {len(saved)}파일 | {' // '.join((t13 or bad)[:2])}",flush=True)
