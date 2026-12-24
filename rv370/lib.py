import subprocess, os, collections, re, xml.etree.ElementTree as E
D = 'src/modules/task/adapters/'
NEW = [D + f + '.test.ts' for f in 'create projects tasks sync-reader sql/create-row sql/tasks sql/same-seq-page'.split()]
OLD = [D + 'old-stores.test.ts']
def run(files, *extra, env=None, timeout=600):
    out = '/tmp/junit.xml'
    if os.path.exists(out): os.remove(out)
    p = subprocess.run(['bun', 'test', *['./' + f for f in files], *extra, '--reporter=junit', '--reporter-outfile=' + out],
                       cwd='apps/bff', capture_output=True, text=True, env={**os.environ, **(env or {})}, timeout=timeout)
    r = dict(names=collections.Counter(), bad=collections.Counter(), skip=0, order=[], rc=p.returncode, err=p.stderr)
    for t in E.parse(out).getroot().iter('testcase'):
        n = t.get('name')
        if t.find('skipped') is not None:
            r['skip'] += 1
            continue
        r['names'][n] += 1; r['order'].append((t.get('classname'), n))
        if t.find('failure') is not None or t.find('error') is not None: r['bad'][n] += 1
    m = re.search(r'(\d+) expect\(\) calls', p.stderr); r['expect'] = int(m[1]) if m else None
    return r
def line(r): return f"tests={sum(r['names'].values())} fail={sum(r['bad'].values())} skip={r['skip']} expect={r['expect']} rc={r['rc']}"
