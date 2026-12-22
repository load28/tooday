import os, re, shutil, subprocess, tempfile
from concurrent.futures import ThreadPoolExecutor
W, T = '.github/workflows/secrets.yml', '.github/pr-tool-steps.yml'
COPY = 'git cat-file -p "$object" >'
GREP = 'grep -qF "scanned ~$bytes bytes "'
M = {
 'unchanged (must pass)': [],
 'cat-file || true': [('> "$copies/$object"; done', '> "$copies/$object" || true; done')],
 'cat-file commit (peels tags)': [(COPY, 'git cat-file commit "$object" >')],
 'commits only': [('for object in $objects; do git', 'for object in $objects; do [ "$(git cat-file -t "$object")" = commit ] || continue; git')],
 'drop committer line': [(COPY, "git cat-file -p \"$object\" | sed '/^committer /d' >")],
 'truncate each object to 100000': [(COPY, 'git cat-file -p "$object" | (head -c 100000; cat > /dev/null) >')],
 'only new commits': [('--no-object-names "$SCAN_RANGE"', '--no-object-names "$SCAN_RANGE" --not refs/remotes/origin/main')],
 'grep any number': [(GREP, 'grep -q "scanned ~[0-9]* bytes "')],
 'grep without tilde': [(GREP, 'grep -qF "$bytes bytes "')],
 'redact 20 percent (new step)': [('--gitleaks-ignore-path "$repo" --redact', '--gitleaks-ignore-path "$repo" --redact=20')],
 'redact 20 percent (old step)': [('--log-opts="${options[*]}" --redact', '--log-opts="${options[*]}" --redact=20')],
 'exit code from grep only': [('--verbose 2>&1 | tee "$log"', '--verbose > "$log" 2>&1 || cat "$log"')],
}
def measure(item):
    name, edits = item; d = tempfile.mkdtemp()
    for p in ('.github', 'scripts', 'package.json'): (shutil.copytree if os.path.isdir(p) else shutil.copy)(p, os.path.join(d, p))
    for f in (W, T):
        t = open(os.path.join(d, f)).read()
        for a, b in edits: assert t.count(a) == 1, (name, f, t.count(a)); t = t.replace(a, b)
        open(os.path.join(d, f), 'w').write(t)
    r = subprocess.run(['bun', 'test', '--timeout', '60000', './scripts/ci/secret-scan.test.ts'], cwd=d, capture_output=True, text=True, env={k: v for k, v in os.environ.items() if k != 'GITHUB_ACTIONS'})
    out = r.stdout + r.stderr; failed = {re.sub(r' \[.*', '', l[7:]) for l in out.split('\n') if l.startswith('(fail)')}
    groups = sorted({(n.split(' > ') + [''])[1] for n in failed})
    return f"{'caught' if r.returncode else 'SURVIVED'} | {name} | {len(failed)} | " + '; '.join(groups) + ('' if failed or not r.returncode else out[-800:])
with ThreadPoolExecutor(4) as pool:
    for line in pool.map(measure, M.items()): print(line, flush=True)
