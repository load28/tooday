import subprocess,sys,concurrent.futures as cf,os,shutil
H='held-scopes.ts';S='task-sync.ts';D='apps/web/src/entities/task/'
A="    entry.answers.set(asker, answer);\n"; GET="entry.answers.get(asker) ?? load(entry)"
REL="          entry.refs--;\n          expireLater(entry);\n"
M=[
('놓을 때 잊음',H,REL,"          entry.refs--;\n          entry.answers.delete(asker);\n          expireLater(entry);\n"),
('도는 동안만 기억',H,A,A+"    void answer.catch(() => {}).finally(() => entry.answers.delete(asker));\n"),
('범위를 버려도 기억',H,"answers: new WeakMap() }","answers: kept(key) }"),
('조건 객체를 물은 쪽으로 봄',S,"subset.subscription ?? subset","subset.where ?? subset"),
('신호를 물은 쪽으로 봄',S,"subset.subscription ?? subset","subset.signal ?? subset"),
('늘 새 쪽으로 봄',S,"subset.subscription ?? subset","{}"),
('실패했으면 누가 물어도 그 실패',H,GET,"entry.answers.get(asker) ?? last.get(entry) ?? load(entry)"),
('받은 것도 처음 답으로',H,"entry.loaded ? true : answerFor(entry, asker)","answerFor(entry, asker)"),
('되물은 것은 놓아도 안 놓음',H,REL,"          if (seen.has(asker)) return;\n          seen.add(asker);\n"+REL),
('두 번째 실패부터 기억',H,A,"    if (tried.has(entry)) entry.answers.set(asker, answer);\n    void answer.catch(() => tried.add(entry));\n"),
('상세만 기억',H,A,"    if (entry.scope.kind === 'task') entry.answers.set(asker, answer);\n"),
('목록만 기억',H,A,"    if (entry.scope.kind !== 'task') entry.answers.set(asker, answer);\n"),
('다른 쪽이 받는 중이면 함께 기다림(동등할 수 있음)',H,GET,"entry.pending ?? entry.answers.get(asker) ?? load(entry)"),
('기억을 Map에(새는 기억)',H,"answers: new WeakMap() }","answers: new Map() as never }"),
]
HEAD="  const held = new Map<string, HeldScope>();\n"
EXTRA={2:"  const all = new Map<string, WeakMap<object, Promise<void>>>();\n  const kept = (key: string) => { const m = all.get(key) ?? new WeakMap<object, Promise<void>>(); all.set(key, m); return m; };\n",6:"  const last = new WeakMap<HeldScope, Promise<void>>();\n",8:"  const seen = new WeakSet<object>();\n",9:"  const tried = new WeakSet<HeldScope>();\n"}
def one(i):
    name,f,old,new=M[i]; w=f'/tmp/m{i}'
    subprocess.run(['cp','-a','--reflink=auto','.',w],check=True)
    p=f'{w}/{D}{f}'; s=open(p).read(); assert s.count(old)==1,(name,s.count(old)); s=s.replace(old,new)
    if i in EXTRA: s=s.replace(HEAD,HEAD+EXTRA[i])
    if i==6: s=s.replace(A,A+"    last.set(entry, answer);\n")
    open(p,'w').write(s)
    r=subprocess.run('timeout -k 5 150 ./node_modules/.bin/vitest run src/entities/task/held-scopes.test.ts src/entities/task/server-cache.test.ts --reporter=dot',shell=True,capture_output=True,text=True,cwd=w+'/apps/web',env={**os.environ,'NO_COLOR':'1'})
    o=r.stdout+r.stderr; bad=sorted({l.strip()[:170] for l in o.splitlines() if ' FAIL ' in l}); shutil.rmtree(w,ignore_errors=True)
    return f"## [mut] {'잡음' if r.returncode else '살아남음'}: {name} | {len(bad)} | {' // '.join(x.split('>',1)[-1] for x in bad[:4])}{' | '+o[-300:] if r.returncode and not bad else ''}"
with cf.ThreadPoolExecutor(3) as ex:
    for l in ex.map(one,range(len(M))): print(l,flush=True)
