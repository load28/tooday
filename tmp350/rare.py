import collections,json,os,subprocess,sys
side,mode=sys.argv[1],sys.argv[2]
E='apps/web/src/entities/task/'
NEW=['server-cache','task-sync','task-sync-cursor','commands','aggregates','project-load','open-collection']
if side=='old': open(E+'server-cache.test.ts','w').write(subprocess.check_output(['git','show','b781cb0:'+E+'server-cache.test.ts'],text=True))
names=NEW if side=='new' else NEW[:1]
files=['src/entities/task/'+f+'.test.ts' for f in names]
def run(pre=()):
    if os.path.exists('/tmp/r.json'): os.remove('/tmp/r.json')
    r=subprocess.run([*pre,'timeout','-k','5','400','node_modules/.bin/vitest','run','--reporter=json','--outputFile=/tmp/r.json',*files],cwd='apps/web',capture_output=True,text=True)
    if not os.path.exists('/tmp/r.json'): return 0,[('NOJSON',(r.stdout+r.stderr)[-200:])],0
    t=[a for f in json.load(open('/tmp/r.json'))['testResults'] for a in f['assertionResults']]
    return len(t),[(a['title'],(a['failureMessages'] or [''])[0].split('\n')[0][:160]) for a in t if a['status']!='passed'],max(a.get('duration') or 0 for a in t)
if mode=='rand':
    src={f:open(E+f+'.test.ts').read() for f in names}
    for x in ['0','0.0003','0.0004','0.5','0.9999999']:
        for f in names: open(E+f+'.test.ts','w').write(src[f]+"\n(await import('vitest')).beforeEach(() => void vi.spyOn(Math, 'random').mockReturnValue(%s));\n"%x)
        total,bad,_=run(); print('## random',x,'테스트',total,'실패',len(bad),flush=True)
        for b in bad: print('   ',*b,sep=' | ',flush=True)
else:
    burners,rounds=int(sys.argv[3]),int(sys.argv[4])
    ps=[subprocess.Popen(['taskset','-c','0','sh','-c','while :; do :; done']) for _ in range(burners)]
    seen=collections.Counter()
    for i in range(rounds):
        total,bad,slow=run(['taskset','-c','0']); print('## 느리게',i,'테스트',total,'가장 긴 것(ms)',round(slow),'실패',len(bad),flush=True)
        for b in bad: seen[b[0]]+=1; print('   ',*b,sep=' | ',flush=True)
    for p in ps: p.kill()
    print('## 모두',dict(seen))
