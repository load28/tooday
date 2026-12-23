import sys, xml.etree.ElementTree as E, collections
def read(p):
    c = collections.Counter()
    for t in E.parse(p).iter('testcase'):
        bad = [x.tag for x in t if x.tag in ('failure', 'skipped', 'error')]
        c[(t.get('file'), t.get('classname'), t.get('name'), ','.join(bad))] += 1
    return c
o, n = read(sys.argv[1]), read(sys.argv[2])
print('main', sum(o.values()), 'new', sum(n.values()))
for k in (o - n): print('사라짐', k)
for k in (n - o): print('생김', k)
