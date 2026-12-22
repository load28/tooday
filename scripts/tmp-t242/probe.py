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
print('git', git(repo, '--version'))
d = small(True); show('small, plain', d, 5)
d = small(True); git(d, 'update-ref', 'refs/tags/HEAD', 'HEAD~2'); show('small, tag named HEAD', d, 20)
d = small(True); git(d, 'update-ref', 'refs/remotes/origin/HEAD', 'HEAD~2'); show('small, remote branch named HEAD', d, 5)
d = small(True); ci(d, '.gitattributes', '*.md foo!bar\n'); show('small, .gitattributes invalid name', d, 20)
d = small(True); ci(d, '.gitattributes', '*.txt -diff\n'); show('small, .gitattributes -diff', d, 3)
d = small(False); git(d, 'checkout', '-q', '-b', 'x', 'HEAD~1'); ci(d, 'a.txt', 'x\n'); git(d, 'checkout', '-q', 'main'); ci(d, 'a.txt', 'm\n')
subprocess.run(['git', 'merge', '-q', 'x'], cwd=d, env=env, capture_output=True); w(d, 'leak.txt', fake + '\n'); w(d, 'a.txt', 'r\n'); git(d, 'add', '--all'); git(d, 'commit', '-q', '-m', 'm'); show('small, only in merge commit', d, 3)

def real(pos):
    d = tempfile.mkdtemp(); shutil.rmtree(d); subprocess.run(['git', 'clone', '-q', '--no-local', repo, d], env=env, check=True)
    if pos == 'newest': ci(d, 'leak.txt', fake + '\n')
    else:
        root = git(d, 'rev-list', '--max-parents=0', 'HEAD').split('\n')[-1]
        git(d, 'checkout', '-q', '--orphan', 'old'); git(d, 'rm', '-rfq', '.')
        env.update(GIT_COMMITTER_DATE='2020-01-01T00:00:00Z', GIT_AUTHOR_DATE='2020-01-01T00:00:00Z'); ci(d, 'leak.txt', fake + '\n'); env.pop('GIT_COMMITTER_DATE'); env.pop('GIT_AUTHOR_DATE')
        git(d, 'checkout', '-q', '-'); 
        branch = [b for b in git(d, 'for-each-ref', '--format=%(refname:short)', 'refs/heads').split('\n') if b != 'old'][0]
        git(d, 'checkout', '-q', branch); git(d, 'merge', '-q', '--allow-unrelated-histories', '--no-edit', 'old')
    return d
for pos in ('newest', 'oldest'):
    d = real(pos); show(f'real, {pos}, plain', d, 3, ('HEAD', 'before'))
    git(d, 'update-ref', 'refs/tags/HEAD', 'HEAD~2'); show(f'real, {pos}, tag named HEAD', d, 20, ('HEAD', 'before', 'fix'))
show('this repo', repo, 1, ('HEAD', '--all', 'before', 'fix', 'fix--all'))
