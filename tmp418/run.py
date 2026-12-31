import subprocess, sys, re, os
B='apps/bff/src/platform/redis-sync-broker.ts'; M='apps/bff/src/platform/sync-message.ts'; S='packages/shared/src/sync.ts'
rd=lambda p: open(p).read()
def wr(p,s): open(p,'w').write(s)
HEAD={p:rd(p) for p in (B,M,S)}
MAIN={B:rd('tmp418/main-broker.ts.txt'),M:rd('tmp418/main-message.ts.txt'),S:HEAD[S]}
PUBOLD="""    this.publish({ v: 1, origin: this.instanceId, ...event });
  }

  private publish(message: SyncMessage): void {
"""
PUBNEW="""    const message: SyncMessage = { v: 1, origin: this.instanceId, ...event };
"""
assert HEAD[B].count(PUBOLD)==1
INLINE={**HEAD,B:HEAD[B].replace(PUBOLD,PUBNEW)}
BASE={'main':MAIN,'T400':HEAD,'inline':INLINE}
SEAT="  v.object({ ...envelope, type: v.literal('seat-taken'), leaseId: syncIdSchema }),\n"
KIND=(M,SEAT,SEAT+"  v.object({ ...envelope, type: v.literal('renamed') }),\n")
END="  onSeatTaken(listener: SeatTakenListener): () => void {\n"
DIRECT=(B,END,"  publishRenamed(userId: string): void {\n    this.publish({ v: 1, origin: this.instanceId, type: 'renamed', userId });\n  }\n\n"+END)
def case(v):
    e='message' if v=='main' else 'event'
    a=f"        this.local.publishSeatTaken({e});\n        break;\n"
    return (B,a,a+f"      case 'renamed':\n        this.local.notify({e}.userId);\n        break;\n")
MUT=[]
for v in ('main','T400','inline'):
    MUT+=[(v,'none',[]),(v,'kind only in schema',[KIND]),(v,'kind + receive case + method that calls publish directly',[KIND,case(v),DIRECT])]
D="    this.deliverLocally(event);\n"
MUT+=[('inline','publish before local delivery',[(B,D,''),(B,"      this.logError('sync_broker_publish_failed', error);\n    });\n","      this.logError('sync_broker_publish_failed', error);\n    });\n"+D)]),
      ('inline','no local delivery',[(B,D,'')])]
T=[f'src/platform/{t}.test.ts' for t in ('redis-sync-broker','sync-message','sync-broker','sse-seat')]+['src/multi-instance.test.ts','src/auth-abuse.test.ts']
tsc=os.path.abspath('node_modules/.bin/tsc')
def types(d): return [l for l in subprocess.run([tsc,'--noEmit','-p','.'],cwd=d,capture_output=True,text=True).stdout.splitlines() if 'error TS' in l]
def apply(v,edits):
    f=dict(BASE[v])
    for p,a,b in edits:
        assert f[p].count(a)==1,(v,a,f[p].count(a)); f[p]=f[p].replace(a,b)
    for p,s in f.items(): wr(p,s)
if sys.argv[1]=='sync':
    for v,name,ed in MUT:
        apply(v,ed); t=types('apps/bff')
        r=subprocess.run(['bun','test',*T],cwd='apps/bff',capture_output=True,text=True); o=r.stdout+r.stderr
        cnt=' '.join(l.strip() for l in o.splitlines() if re.match(r'^ *\d+ (pass|fail|skip)$',l))
        print(f"R|{v}|{name}|types {'ok' if not t else 'STOP'}|tests exit {r.returncode} {cnt}",flush=True)
        for l in t: print('R|   '+l[:230])
    apply('inline',[]); r=subprocess.run(['node_modules/.bin/biome','check',B,M],capture_output=True,text=True); print('R|inline biome',r.returncode)
else:
    a="  v.object({ kind: v.literal('projects') }),\n"
    apply('T400',[(S,a,a+"  v.object({ kind: v.literal('tag'), tagId: v.string() }),\n")])
    for d in ('packages/shared','apps/bff','apps/web'):
        for l in types(d): print('R|scope '+d+' '+l[:200])
    print('R|scope done')
