import os, re, shutil, subprocess, tempfile
from concurrent.futures import ThreadPoolExecutor
repo = os.getcwd()
FILES = ['.github/workflows/secrets.yml', '.github/pr-tool-steps.yml']
O = '(--no-renames --text --remerge-diff "$SCAN_RANGE")'
P = '"${options[@]}" 2>&1 > /dev/null || echo "git log: exit $?"'
L = '--log-opts="${options[*]}"'
G = 'gitleaks detect --source . ' + L + ' --redact --no-banner --verbose\n'
R = '          octopus="$(git rev-list --min-parents=3 "$SCAN_RANGE")"\n'
C = '          if [ -n "$octopus" ]; then echo "부모가 셋 이상인 머지 커밋은 검사하지 못한다: $octopus"; exit 1; fi\n'
E = '          if [ -n "$errors" ]; then echo "$errors"; exit 1; fi\n'
opt = lambda s: [(O, '(' + s + ' "$SCAN_RANGE")')]
A = '-U0 "${options[@]}"'
M = {
 'this PR (must pass)': [],
 'cdabb93: --no-renames only in git log': opt('--text --remerge-diff') + [(A, '-U0 --no-renames "${options[@]}"')],
 '--no-renames only in gitleaks': opt('--text --remerge-diff') + [(L, '--log-opts="--no-renames ${options[*]}"')],
 'no --no-renames': opt('--text --remerge-diff'),
 '--find-renames': opt('--find-renames --text --remerge-diff'),
 'options only to gitleaks': [(A, '-U0 "$SCAN_RANGE"')],
 '--remerge-diff only in gitleaks': opt('--no-renames --text') + [(L, '--log-opts="--remerge-diff ${options[*]}"')],
 '--text only in gitleaks': opt('--no-renames --remerge-diff') + [(L, '--log-opts="--text ${options[*]}"')],
 'options only to git log': [(L, '--log-opts="$SCAN_RANGE"')],
 'no --text': opt('--no-renames --remerge-diff'),
 'no --remerge-diff': opt('--no-renames --text'),
 '-m': opt('--no-renames --text -m'),
 'preflight stderr dropped': [(P, P.replace('2>&1 > /dev/null', '> /dev/null 2>&1'))],
 'preflight gone': [(E, '')],
}
def run(d, path):
    r = subprocess.run(['bun', 'test', '--timeout', '60000', path], cwd=d, capture_output=True, text=True, env={k: v for k, v in os.environ.items() if k != 'GITHUB_ACTIONS'})
    out = r.stdout + r.stderr
    failed = [re.sub(r' \[[\d.]+m?s\]$', '', l[7:]) for l in out.split('\n') if l.startswith('(fail)')]
    groups = {}
    for name in failed:
        key = name.split(' > ')[1] if ' > ' in name else name
        groups[key] = groups.get(key, 0) + 1
    return r.returncode, len(failed), groups, out
def measure(item, files=FILES, path='./scripts/ci/secret-scan.test.ts'):
    name, edits = item
    d = tempfile.mkdtemp()
    for p in ('.github', 'scripts', 'package.json'):
        s = os.path.join(repo, p); (shutil.copytree if os.path.isdir(s) else shutil.copy)(s, os.path.join(d, p))
    for f in files:
        q = os.path.join(d, f); t = open(q).read()
        for a, b in edits:
            assert t.count(a) == 1, (name, f, a, t.count(a)); t = t.replace(a, b)
        open(q, 'w').write(t)
    code, n, groups, out = run(d, path)
    return f"{'caught' if code else 'PASSED'} | {name} | {n} | " + '; '.join(f'{k} x{v}' for k, v in groups.items()) + ('' if n or not code else '\n' + out[-1500:])
with ThreadPoolExecutor(4) as pool:
    for line in pool.map(measure, M.items()): print(line, flush=True)
