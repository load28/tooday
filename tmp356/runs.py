import sys;sys.path.insert(0,'tmp356')
from lib import *
o=run(OLD,'/tmp/o.xml');print('old     ',line(o))
w=run(NEW,'/tmp/w.xml');print('together',line(w),'names same',o['al']==w['al'])
tot=collections.Counter();ex=0
for f in NEW:
    r=run([f],'/tmp/a.xml');tot+=r['al'];ex+=r['expect'];print('alone',f[len(D):],line(r))
    if r['rc']: print(r['err'][-2000:])
print('alone sum',sum(tot.values()),'expect',ex,'names same',tot==o['al'])
for f in NEW:
    rs=[run([f],'/tmp/s.xml','--randomize',f'--seed={s}') for s in range(1,9)]
    print('shuffled',f[len(D):],'fail',sum(r['rc']!=0 for r in rs),'orders',len({r['order'] for r in rs}),flush=True)
for name in ('rev','rand'):
    fs=NEW[::-1] if name=='rev' else NEW
    r=run(fs,'/tmp/s.xml',*(['--randomize','--seed=7'] if name=='rand' else []));print('all',name,line(r))
F='apps/bff/'+D+'stores.fixture.ts';s=open(F).read()
for n,a,b in [('without sql',"  sqlImplementation('sql(postgres)', testDatabase),\n",''),('without memory','BACKENDS.map(','BACKENDS.slice(1).map(')]:
    assert s.count(a)==1;open(F,'w').write(s.replace(a,b));print(n,line(run(NEW,'/tmp/d.xml')));open(F,'w').write(s)
dead={'PG_TEST_URL':'postgres://postgres:postgres@localhost:5999/none'}
for n,fs in (('old',OLD),('new',NEW)): print('no postgres',n,line(run(fs,'/tmp/n.xml',env=dead)))
