import collections, os, re, shutil, subprocess, tempfile
repo = os.getcwd()
wf = open('.github/workflows/secrets.yml').read()
i = wf.index('        run: |\n          errors=')
STEP = '\n'.join(l[10:] for l in wf[i:].split('\n')[1:4])
OLD = 'git log -p -U0 "$SCAN_RANGE" > /dev/null\n' + STEP.split('\n')[2]
BEFORE = 'gitleaks detect --source . --redact --no-banner --verbose'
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
KINDS = ('sha', '--all', '9f1106a', 'main')
def show(label, d, n, kinds=KINDS):
    for k in kinds:
        cmd, rng = {'sha': (STEP, git(d, 'rev-parse', '--verify', 'HEAD^0')), '--all': (STEP, '--all'), '9f1106a': (OLD, 'HEAD'), 'main': (BEFORE, '')}[k]
        for key, cnt in sorted(run(d, cmd, rng, n).items(), key=str): print(f'{label} | {k} | x{cnt} exit={key[0]} {key[1]} commits={key[2]} {key[3]}')
def small(leak=True):
    d = tempfile.mkdtemp(); git(d, 'init', '-q', '-b', 'main'); ci(d, 'a.txt', 'a\n')
    if leak: ci(d, 'leak.txt', fake + '\n')
    ci(d, 'b.txt', 'b\n'); return d
def pr(where):
    d = tempfile.mkdtemp(); git(d, 'init', '-q', '-b', 'main'); ci(d, 'a.txt', 'a\n'); git(d, 'checkout', '-q', '-b', 'pr')
    ci(d, 'p1.txt', 'p\n')
    if where == 'pr': ci(d, 'leak.txt', fake + '\n'); git(d, 'rm', '-q', 'leak.txt'); git(d, 'commit', '-q', '-m', 'rm')
    ci(d, 'p2.txt', 'p\n'); git(d, 'checkout', '-q', 'main'); ci(d, 'm1.txt', 'm\n')
    if where == 'main': ci(d, 'leak.txt', fake + '\n')
    ci(d, 'm2.txt', 'm\n'); git(d, 'checkout', '-q', '--detach'); git(d, 'merge', '-q', '--no-ff', '--no-edit', 'pr'); return d
print('git', git(repo, '--version'))
show('plain', small(), 3)
d = small(); git(d, 'update-ref', 'refs/tags/HEAD', 'HEAD~2'); show('tag named HEAD', d, 20)
d = small(); ci(d, 'HEAD', 'x\n'); show('file named HEAD', d, 10)
d = small(); ci(d, '.gitattributes', '*.md foo!bar\n'); show('invalid attribute', d, 20)
ci(d, '.gitattributes', '*.md text\n'); show('invalid attribute, then fixed', d, 10)
d = small(); git(d, 'update-ref', 'refs/tags/' + git(d, 'rev-parse', 'HEAD'), 'HEAD~2'); show('tag named by the commit hash', d, 10, ('sha',))
d = small(); git(d, 'tag', '-a', 'v1', '-m', 'v1'); r = run(d, STEP, git(d, 'rev-parse', 'v1'), 5); print('annotated tag object as range |', dict(r))
for where in ('pr', 'main', 'none'): show(f'PR merge commit, leak in {where}', pr(where), 5)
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
    d = real(date); git(d, 'update-ref', 'refs/tags/HEAD', 'HEAD'); show(f'real, {label}, tag named HEAD', d, 10, ('sha', '9f1106a', 'main'))
    git(d, 'update-ref', '-d', 'refs/tags/HEAD'); ci(d, '.gitattributes', '*.md foo!bar\n'); show(f'real, {label}, invalid attribute', d, 10, ('sha', '9f1106a', 'main'))
show('this repo', repo, 1)
