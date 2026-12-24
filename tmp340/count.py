import json,sys,collections
rows=[json.loads(l) for l in open(sys.argv[1])]
if 'when' in rows[0]:
    by=collections.Counter((r['when'],r['env'],tuple(r['values'])==(0.5,0.5)) for r in rows)
    for k,v in sorted(by.items()): print('##',k,v)
    print('## files',len({r['file'] for r in rows}))
    sys.exit()
t=collections.Counter(r['test'] for r in rows if r['jitter'])
print('## unpinned jitter tests',len(t))
if len(sys.argv)>2:
    for k,v in sorted(t.items()): print('##  ',v,k)
    for k,v in collections.Counter(r['caller'] for r in rows if not r['jitter']).most_common(30): print('## caller',v,k)
