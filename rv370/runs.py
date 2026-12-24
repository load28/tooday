import sys, re, glob; sys.path.insert(0, 'rv370')
from lib import *
o = run(OLD); print('old', line(o))
w = run(NEW); print('new', line(w), 'same names', o['names'] == w['names'])
for c in sorted({c for c, _ in w['order']}): print('   group', c)
tot = collections.Counter(); ex = 0
for f in NEW:
    r = run([f]); tot += r['names']; ex += r['expect']; print('alone', f[len(D):], line(r))
print('alone sum', sum(tot.values()), ex, tot == o['names'])
for f in OLD + NEW:
    rs = [run([f], '--randomize', f'--seed={s}') for s in range(101, 113)]
    print('shuffle', f[len(D):], 'fail', sum(x['rc'] != 0 for x in rs), 'orders', len({tuple(x['order']) for x in rs}), flush=True)
for f in NEW:
    ran = bad = 0
    names = sorted({n for _, n in run([f])['order']})
    for n in names:
        r = run([f], '-t', re.escape(n) + '$'); ran += sum(r['names'].values()); bad += r['rc'] != 0
        if r['rc'] or not r['names']: print('  !', n, line(r))
    print('one by one', f[len(D):], 'names', len(names), 'ran', ran, 'bad', bad, flush=True)
allf = sorted(f[len('apps/bff/'):] for f in glob.glob('apps/bff/src/**/*.test.ts', recursive=True))
fo = run([f for f in allf if f not in NEW]); print('bff old', line(fo), dict(fo['bad']), flush=True)
fw = run([f for f in allf if f not in OLD]); print('bff new', line(fw), dict(fw['bad']))
print('only old', dict(fo['names'] - fw['names'])); print('only new', dict(fw['names'] - fo['names']))
dead = {'PG_TEST_URL': 'postgres://postgres:postgres@localhost:5999/none'}
for n, fs in (('old', OLD), ('new', NEW)): print('no postgres', n, line(run(fs, env=dead)))
