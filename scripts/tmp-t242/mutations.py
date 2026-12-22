import os, shutil, subprocess, tempfile
repo = os.getcwd()
W, T = '.github/workflows/secrets.yml', '.github/pr-tool-steps.yml'
G = 'gitleaks detect --source . --log-opts="$SCAN_RANGE" --redact --no-banner --verbose'
E = 'errors="$(git log -p -U0 --no-renames "$SCAN_RANGE" 2>&1 > /dev/null || echo "git log: exit $?")"'
I = 'if [ -n "$errors" ]; then echo "$errors"; exit 1; fi'
S = '|| github.sha }}'
both = {
 'redirect order': (E, E.replace('2>&1 > /dev/null', '> /dev/null 2>&1')),
 'stderr dropped': (E, E.replace('2>&1 > /dev/null', '2> /dev/null > /dev/null')),
 'exit code dropped to true': (E, E.replace('echo "git log: exit $?"', 'true')),
 'exit 0': (I, I.replace('exit 1', 'exit 0')),
 'only fatal': (I, I.replace('[ -n "$errors" ]', '[[ "$errors" == *fatal* ]]')),
 'only exit line': (I, I.replace('[ -n "$errors" ]', '[[ "$errors" == *exit* ]]')),
 'HEAD in gitleaks only': (G, G.replace('"$SCAN_RANGE"', '"${SCAN_RANGE/#[0-9a-f]*/HEAD}"')),
 'parents only': (G, G.replace('"$SCAN_RANGE"', '"$SCAN_RANGE --not $SCAN_RANGE^1"')),
 '--max-count=1': (G, G.replace('"$SCAN_RANGE"', '"--max-count=1 $SCAN_RANGE"')),
 'no pull_request head': (S, "|| github.event.pull_request.base.sha || github.sha }}"),
 'before..after': (S, "|| format('{0}..{1}', github.event.before, github.sha) }}"),
}
def run(d, *a):
    r = subprocess.run(a, cwd=d, capture_output=True, text=True, env={k: v for k, v in os.environ.items() if k != 'GITHUB_ACTIONS'})
    return r.returncode, sum(l.startswith('(fail)') for l in (r.stdout + r.stderr).split('\n'))
def measure(name, a, b, files):
    d = tempfile.mkdtemp()
    for p in ('.github', 'scripts', 'deploy', 'package.json'):
        s = os.path.join(repo, p); (shutil.copytree if os.path.isdir(s) else shutil.copy)(s, os.path.join(d, p))
    shutil.rmtree(os.path.join(d, 'scripts/tmp-t242')); os.remove(os.path.join(d, '.github/workflows/tmp-t242-review.yml'))
    for f in files:
        q = os.path.join(d, f); s = open(q).read(); assert a in s, (name, f); open(q, 'w').write(s.replace(a, b, 1))
    r = [run(d, 'bun', 'test', './scripts/ci/secret-scan.test.ts'), run(d, 'bun', 'test', './scripts/ci/pr-check-steps.test.ts'), run(d, 'bun', 'scripts/ci/check-pr-workflow-keys.ts', '.github/workflows')]
    print(('caught ' if any(x[0] for x in r) else 'MISSED '), name, 'files', len(files), 'secret-scan', r[0], 'steps', r[1], 'keys', r[2][0], flush=True)
import concurrent.futures as cf
with cf.ThreadPoolExecutor(3) as pool:
    jobs = [pool.submit(measure, 'original', G, G, [W])] + [pool.submit(measure, 'table too: ' + n, a, b, [W, T]) for n, (a, b) in both.items()]
    for j in jobs: j.result()
