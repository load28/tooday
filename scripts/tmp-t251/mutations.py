import os, re, shutil, subprocess, tempfile
from concurrent.futures import ThreadPoolExecutor
repo = os.getcwd()
FILES = ['.github/workflows/secrets.yml', '.github/pr-tool-steps.yml']
O = '(--text --remerge-diff "$SCAN_RANGE")'
P = '"${options[@]}" 2>&1 > /dev/null || echo "git log: exit $?"'
L = '--log-opts="${options[*]}"'
G = 'gitleaks detect --source . ' + L + ' --redact --no-banner --verbose\n'
R = '          octopus="$(git rev-list --min-parents=3 "$SCAN_RANGE")"\n'
C = '          if [ -n "$octopus" ]; then echo "부모가 셋 이상인 머지 커밋은 검사하지 못한다: $octopus"; exit 1; fi\n'
E = '          if [ -n "$errors" ]; then echo "$errors"; exit 1; fi\n'
opt = lambda s: [(O, '(' + s + ' "$SCAN_RANGE")')]
M = {
 'this PR (must pass)': [],
 'before (main)': [('          options=' + O + '\n', ''), ('"${options[@]}"', '"$SCAN_RANGE"'), (L, '--log-opts="$SCAN_RANGE"'), (R + C, '')],
 'no --text': opt('--remerge-diff'),
 'no --remerge-diff': opt('--text'),
 'GIT_ATTR_SOURCE for --text': [('          options=' + O, '          export GIT_ATTR_SOURCE="$(git hash-object -t tree /dev/null)"\n          options=(--remerge-diff "$SCAN_RANGE")')],
 '-m': opt('--text -m'),
 '--diff-merges=first-parent': opt('--text --diff-merges=first-parent'),
 '--cc': opt('--text --cc'),
 '-c': opt('--text -c'),
 '--diff-merges=on': opt('--text --diff-merges=on'),
 'dir for merges': opt('--text') + [(G, G + '          gitleaks dir . --redact --no-banner --verbose\n')],
 'dir for everything hidden': [('options=' + O, 'options=("$SCAN_RANGE")'), (G, G + '          gitleaks dir . --redact --no-banner --verbose\n')],
 '--no-merges': opt('--text --remerge-diff --no-merges'),
 '--merges': opt('--text --remerge-diff --merges'),
 '--first-parent': opt('--text --remerge-diff --first-parent'),
 '--diff-filter=AM': opt('--text --remerge-diff --diff-filter=AM'),
 '--max-count=5': opt('--text --remerge-diff --max-count=5'),
 'octopus check gone': [(R + C, '')],
 'octopus only reported': [(C, C.replace('exit 1; ', ''))],
 'octopus without reason': [(C, C.replace(': $octopus', ''))],
 'octopus silent': [(C, '          [ -z "$octopus" ]\n')],
 'octopus check --all': [(R, R.replace('"$SCAN_RANGE"', '--all'))],
 'octopus check HEAD': [(R, R.replace('"$SCAN_RANGE"', 'HEAD'))],
 'octopus check only tip': [(R, R.replace('"$SCAN_RANGE"', '--max-count=1 --no-walk "$SCAN_RANGE"'))],
 '--min-parents=2': [(R, R.replace('=3', '=2'))],
 '--min-parents=4': [(R, R.replace('=3', '=4'))],
 'octopus check before gitleaks': [(R + C, ''), ('          ' + G, R + C + '          ' + G)],
 'options[0] to gitleaks': [(L, '--log-opts="$options"')],
 'range missing in gitleaks': [(L, '--log-opts="--text --remerge-diff"')],
 'options only to git log': [(L, '--log-opts="$SCAN_RANGE"')],
 'options only to gitleaks': [('"${options[@]}"', '"$SCAN_RANGE"')],
 'gitleaks || true': [(G, G.replace('\n', ' || true\n'))],
 'gitleaks --exit-code 0': [(G, G.replace('\n', ' --exit-code 0\n'))],
 'no --redact': [(' --redact', '')],
 'preflight stderr dropped': [(P, P.replace('2>&1 > /dev/null', '> /dev/null 2>&1'))],
 'preflight exit code dropped': [(P, P.replace(' || echo "git log: exit $?"', ' || true'))],
 'preflight only reports': [(E, E.replace(' exit 1;', ''))],
 'preflight gone': [(E, '')],
 'preflight without --no-renames': [(' --no-renames', '')],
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
steps = './scripts/ci/pr-check-steps.test.ts'
print('steps table, workflow only:', measure(('options only to gitleaks', M['options only to gitleaks']), FILES[:1], steps))
