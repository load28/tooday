import sys;sys.path.insert(0,'tmp356')
from lib import *
import glob
def all_files(drop): return sorted(f[len('apps/bff/'):] for f in glob.glob('apps/bff/src/**/*.test.ts',recursive=True) if f[len('apps/bff/'):] not in drop)
o=run(all_files(NEW),'/tmp/fo.xml');print('full old',line(o),flush=True)
w=run(all_files(OLD),'/tmp/fw.xml');print('full new',line(w))
print('only old',dict(o['al']-w['al']),'only new',dict(w['al']-o['al']))
for r in (o,w):
    if r['bad']: print(r['bad'])
