"""변이 실행기. run(작업 폴더, [(이름, 파일, 옛 문자열, 새 문자열)...], 명령). 변이마다 작업 폴더의 하드링크 사본에서 돌린다(동시 4개)."""
import subprocess, os, shutil, tempfile
from concurrent.futures import ThreadPoolExecutor
def run(root, items, cmd, workers=4, setup=None):
    if 'SHARD' in os.environ: items = [x for i, x in enumerate(items) if i % 3 == int(os.environ['SHARD'])]
    root = os.path.abspath(root); base = tempfile.mkdtemp(prefix='mut-', dir=os.path.dirname(root))
    def one(arg):
        i, (name, path, old, new) = arg
        src = open(os.path.join(root, path)).read()
        if setup: src = setup(path, src)
        if src.count(old) != 1: return name, None, [f'옛 문자열 {src.count(old)}개']
        d = os.path.join(base, str(i)); subprocess.run(['cp', '-al', root, d], check=True)
        p = os.path.join(d, path); os.unlink(p); open(p, 'w').write(src.replace(old, new))
        r = subprocess.run(cmd, shell=True, cwd=d, capture_output=True, text=True, stdin=subprocess.DEVNULL, timeout=110)
        out = r.stdout + r.stderr; shutil.rmtree(d)
        fails = [l.strip()[:120] for l in out.splitlines() if l.startswith('(fail)') or ' FAIL ' in l or l.strip().startswith('×')]
        return name, r.returncode, fails or out.splitlines()[-3:]
    alive = []
    with ThreadPoolExecutor(workers) as ex:
        for name, code, fails in ex.map(one, enumerate(items)):
            print('잡음' if code else '살음' if code == 0 else '오류', name, '|', len(fails), '|', fails[:1], flush=True)
            if not code: alive.append(name)
    shutil.rmtree(base); print('살아남음:', alive)
