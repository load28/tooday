import json,subprocess,sys
E='apps/web/src/entities/task/'; Y=E+'synced-rows.ts'; S=E+'source-rows.ts'; T=E+'task-sync.ts'
PF="await projectRows.forget(missingFrom(answered.projects, held.projects).filter(({ stamp }) => stamp <= latestCursor));"
TF="await taskRows.forget(missingFrom(answered.tasks, held.tasks));"
TAKE="    hear(current.map(refOf));\n    return current.filter(({ row }) => present.has(row.id) || acceptsNew(row)).map(put);"
FG="    async forget(refs: readonly StampedId[]): Promise<void> {\n      if (!sink) return;\n      await commitChanges(sink, takeOut(refs.filter(isUnchanged)));"
FG2="    async forget(refs: readonly StampedId[], drop = false): Promise<void> {\n      if (!sink) return;\n      const gone = refs.filter(isUnchanged);\n      if (drop) for (const { id } of gone) heard.delete(id);\n      await commitChanges(sink, takeOut(gone));"
OUTD="ref.stamp < heardStamp(ref.id) || isUnchanged(ref)"
M=[
('none',[]),
('project boundary < cursor',[(S,'stamp <= latestCursor','stamp < latestCursor')]),
('project removed at cursor (remove)',[(S,PF,"await projectRows.remove(missingFrom(answered.projects, held.projects).map(({ id }) => ({ id, stamp: latestCursor })));")]),
('project no rule (design)',[(S,".filter(({ stamp }) => stamp <= latestCursor)","")]),
('project earliest cursor',[(S,"Math.max(...snapshots","Math.min(...snapshots")]),
('project never dropped',[(S,PF,"void latestCursor;")]),
('half: refused rows not heard',[(Y,TAKE,"    const taken = current.filter(({ row }) => present.has(row.id) || acceptsNew(row));\n    hear(taken.map(refOf));\n    return taken.map(put);")]),
('half: forget drops memory',[(Y,FG,FG2.replace('drop = false','drop = true'))]),
('half of half: only expiry drops memory',[(Y,FG,FG2),(T,"rows.tasks.refs((task) => !scopes.covers(task)))","rows.tasks.refs((task) => !scopes.covers(task)), true)")]),
('half of half: only answers drop memory',[(Y,FG,FG2),(S,TF,"await taskRows.forget(missingFrom(answered.tasks, held.tasks), true);")]),
('absent row needs newer',[(Y,OUTD,"ref.stamp <= heardStamp(ref.id)")]),
('present row takes same',[(Y,OUTD,"ref.stamp < heardStamp(ref.id)")]),
('absent row takes older',[(Y,OUTD,"present.has(ref.id) && ref.stamp <= heardStamp(ref.id)")]),
('snapshots also ask acceptsNew',[(S,"await taskRows.apply(snapshot.tasks.map(byVersion));","await taskRows.apply(snapshot.tasks.map(byVersion), acceptsNew);")]),
('delta ignores acceptsNew',[(S,"      acceptsNew,\n    );","    );")]),
('present row asks acceptsNew',[(Y,"present.has(row.id) || acceptsNew(row)","acceptsNew(row)")]),
('detach keeps memory',[(Y,"      heard.clear();\n","")]),
('task missing from answer kept',[(S,TF,"")]),
('task missing: next version only',[(S,TF,"await taskRows.remove(missingFrom(answered.tasks, held.tasks).map(({ id, stamp }) => ({ id, stamp: stamp + 1 })));")]),
('save answer not heard',[(Y,"if (sink) commit(sink, takeIn(rows));","if (sink) { const before = new Map(heard); const writes = takeIn(rows); for (const { row } of rows) if (before.has(row.id)) heard.set(row.id, before.get(row.id) ?? 0); commit(sink, writes); }")]),
]
k,n=map(int,sys.argv[1].split('/'))
for i,(name,edits) in enumerate(M):
    if i%n!=k: continue
    for f,o,w in edits:
        s=open(f).read(); assert s.count(o)==1,(name,s.count(o)); open(f,'w').write(s.replace(o,w))
    subprocess.run(['bunx','--no-install','vitest','run','--reporter=json','--outputFile=/tmp/r.json'],cwd='apps/web',capture_output=True,timeout=400)
    r=json.load(open('/tmp/r.json')); fails=[(t['name'].split('/')[-1],a['fullName'][-90:]) for t in r['testResults'] for a in t['assertionResults'] if a['status']=='failed']
    by={}
    for f,_ in fails: by[f]=by.get(f,0)+1
    print(f"## {'CAUGHT' if fails else 'ALIVE '} | {name} | total {r['numTotalTests']} | {by}",flush=True)
    for f,a in fails[:14]: print('##    ',f,'|',a,flush=True)
    subprocess.run(['git','checkout','-q','--',E]); subprocess.run(['rm','-f','/tmp/r.json'])
