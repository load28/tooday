import collections, os, re, shutil, subprocess, tempfile
repo = os.getcwd()
wf = open('.github/workflows/secrets.yml').read()
i = wf.index('        run: |\n          git log -p')
STEP = '\n'.join(l[10:] for l in wf[i:].split('\n')[1:3])
BEFORE = 'gitleaks detect --source . --redact --no-banner --verbose'
FIX = 'errors="$(git log -p -U0 "$SCAN_RANGE" 2>&1 > /dev/null || echo "git log: exit $?")"\nif [ -n "$errors" ]; then echo "$errors"; exit 1; fi\n' + STEP.split('\n')[1]
print('STEP:\n' + STEP)
B36 = '0123456789abcdefghijklmnopqrstuvwxyz'
fake = 'gh' + 'p_' + ''.join(B36[(k * 7) % 36] for k in range(36))
env = {**os.environ, 'GIT_CONFIG_GLOBAL': '/dev/null', 'GIT_CONFIG_NOSYSTEM': '1', 'GIT_AUTHOR_NAME': 't', 'GIT_AUTHOR_EMAIL': 't@example.com', 'GIT_COMMITTER_NAME': 't', 'GIT_COMMITTER_EMAIL': 't@example.com'}
def git(d, *a): return subprocess.run(['git', *a], cwd=d, env=env, check=True, capture_output=True, text=True).stdout.strip()
def w(d, f, s): open(os.path.join(d, f), 'w').write(s)
def ci(d, f, s): w(d, f, s); git(d, 'add', '--all'); git(d, 'commit', '-q', '-m', 'c')
def run(d, cmd, rng, n):
    seen = collections.Counter()
    for _ in range(n):
        r = subprocess.run(['bash', '--noprofile', '--norc', '-eo', 'pipefail', '-c', cmd], cwd=d, env={**env, 'SCAN_RANGE': rng}, capture_output=True, text=True)
        out = re.sub(r'\x1b\[[0-9;]*m', '', r.stdout + r.stderr)
        assert fake not in out
        c = re.search(r'(\d+) commits scanned', out)
        seen[(r.returncode, 'found' if 'leak.txt' in out else 'NOT found', c and int(c[1]), 'stderr' if '[git]' in out else '')] += 1
    return seen
def show(label, d, n, kinds=('HEAD', '--all', 'before', 'fix', 'fix--all')):
    for k in kinds:
        cmd, rng = {'HEAD': (STEP, 'HEAD'), '--all': (STEP, '--all'), 'before': (BEFORE, ''), 'fix': (FIX, 'HEAD'), 'fix--all': (FIX, '--all')}[k]
        for key, cnt in sorted(run(d, cmd, rng, n).items(), key=str): print(f'{label} | {k} | x{cnt} exit={key[0]} {key[1]} commits={key[2]} {key[3]}')
def small(leak):
    d = tempfile.mkdtemp(); git(d, 'init', '-q', '-b', 'main'); ci(d, 'a.txt', 'a\n')
    if leak: ci(d, 'leak.txt', fake + '\n')
    ci(d, 'b.txt', 'b\n'); return d
def real(depth_date):
    d = tempfile.mkdtemp(); shutil.rmtree(d); subprocess.run(['git', 'clone', '-q', '--no-local', repo, d], env=env, check=True)
    top = git(d, 'rev-parse', 'HEAD')
    w(d, 'leak.txt', fake + '\n'); blob = git(d, 'hash-object', '-w', 'leak.txt'); os.remove(os.path.join(d, 'leak.txt'))
    tree = subprocess.run(['git', 'mktree'], cwd=d, env=env, input=f'100644 blob {blob}\tleak.txt\n', check=True, capture_output=True, text=True).stdout.strip()
    e = {**env, 'GIT_COMMITTER_DATE': depth_date, 'GIT_AUTHOR_DATE': depth_date}
    side = subprocess.run(['git', 'commit-tree', tree, '-m', 'side'], cwd=d, env=e, check=True, capture_output=True, text=True).stdout.strip()
    merge = git(d, 'commit-tree', top + '^{tree}', '-p', top, '-p', side, '-m', 'merge'); git(d, 'reset', '-q', '--hard', merge)
    return d
for label, date in (('old commit', '2020-01-01T00:00:00Z'), ('new commit', '2026-12-22T07:00:00Z')):
    d = real(date); show(f'real, {label}, plain', d, 2, ('HEAD', 'before'))
    git(d, 'update-ref', 'refs/tags/HEAD', 'HEAD'); show(f'real, {label}, tag named HEAD', d, 15, ('HEAD', 'before', 'fix'))
    git(d, 'update-ref', '-d', 'refs/tags/HEAD'); ci(d, '.gitattributes', '*.md foo!bar\n'); show(f'real, {label}, invalid attribute', d, 15, ('HEAD', 'before', 'fix'))
show('this repo', repo, 1, ('HEAD', '--all', 'before', 'fix', 'fix--all'))
