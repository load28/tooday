import os, shutil, subprocess, tempfile
repo = os.getcwd()
W, T = '.github/workflows/secrets.yml', '.github/pr-tool-steps.yml'
G = 'gitleaks detect --source . --log-opts="$SCAN_RANGE" --redact --no-banner --verbose'
P = 'git log -p -U0 "$SCAN_RANGE" > /dev/null'
both = {
 '--since=1.week': (G, G.replace('"$SCAN_RANGE"', '"--since=1.week $SCAN_RANGE"')),
 '--max-count=1': (G, G.replace('"$SCAN_RANGE"', '"--max-count=1 $SCAN_RANGE"')),
 '--no-git': (G, G + ' --no-git'),
 '--not other refs': (G, G.replace('"$SCAN_RANGE"', '"$SCAN_RANGE --not --remotes=origin/main"')),
 '-- src path': (G, G.replace('"$SCAN_RANGE"', '"$SCAN_RANGE -- apps"')),
 'enable other rule': (G, G + ' --enable-rule=generic-api-key'),
 'precheck -1': (P, P.replace('-p -U0', '-1')),
 'precheck in background': (P, P + ' &'),
 'precheck after scan': (P + '\n          ' + G, G + '\n          ' + P),
 'precheck ; true': (P, P + '; true'),
 'scan piped to tee': (G, G + ' 2>&1 | tee /dev/null'),
}
only = {
 'tags-ignore': ('  push:\n', "  push:\n    tags-ignore: ['**']\n"),
 'branches-ignore dependabot': ('  push:\n', "  push:\n    branches-ignore: ['dependabot/**']\n"),
 'monthly cron': ("'0 0 * * 1'", "'0 0 1 * *'"),
 'checkout ref main': ('          fetch-depth: 0\n', '          fetch-depth: 0\n          ref: main\n'),
 'checkout filter blob:none': ('          fetch-depth: 0\n', '          fetch-depth: 0\n          filter: blob:none\n'),
 'config env': ('env:\n  GITLEAKS_VERSION', 'env:\n  GITLEAKS_CONFIG: x.toml\n  GITLEAKS_VERSION'),
 'range on job env': ('    timeout-minutes: 10\n', '    timeout-minutes: 10\n    env:\n      SCAN_RANGE: HEAD\n'),
 'schedule contains push': ("github.event_name == 'schedule' ||", "github.event_name != 'schedule' ||"),
 'permissions write': ('  contents: read\n', '  contents: write\n'),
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
measure('original', G, G, [W])
for n, (a, b) in both.items(): measure('table too: ' + n, a, b, [W, T])
for n, (a, b) in only.items(): measure(n, a, b, [W])
