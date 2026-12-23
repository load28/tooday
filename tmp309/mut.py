import importlib.util, os, signal, subprocess, sys
spec = importlib.util.spec_from_file_location('m', f'tmp309/{sys.argv[1]}.mut.py')
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
k, n = map(int, sys.argv[2].split('/'))
for i, (name, file, old, new) in enumerate(m.MUTANTS):
    if i % n != k:
        continue
    src = open(file).read()
    if src.count(old) != 1:
        print(f'## [mut] 못 찾음: {name}', flush=True)
        continue
    open(file, 'w').write(src.replace(old, new))
    log = open('/tmp/mut.log', 'w+')
    p = subprocess.Popen(m.TEST, shell=True, stdout=log, stderr=subprocess.STDOUT, start_new_session=True)
    try:
        code = p.wait(timeout=45)
    except subprocess.TimeoutExpired:
        os.killpg(p.pid, signal.SIGKILL)
        p.wait()
        code = '멈춤'
    log.seek(0)
    bad = sorted({l.strip()[:150] for l in log.read().splitlines() if ' FAIL ' in l or '×' in l})
    print(f"## [mut] {'살아남음' if code == 0 else '잡음'}({code}): {name} | {len(bad)} | {' // '.join(bad[:2])}", flush=True)
    open(file, 'w').write(src)
