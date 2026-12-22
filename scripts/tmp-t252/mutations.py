import os, re, shutil, subprocess, sys, tempfile
from concurrent.futures import ThreadPoolExecutor
shard, shards = int(sys.argv[1]), int(sys.argv[2])
repo = os.getcwd()
FILES = ['.github/workflows/secrets.yml', '.github/pr-tool-steps.yml']
LIST = '''objects="$(git rev-list --objects --filter=tree:0 --no-object-names "$SCAN_RANGE")"'''
LOOP = 'for object in $objects; do git cat-file -p "$object" > "$copies/$object"; done'
CD = '          cd "$copies"\n'
BYTES = '''          bytes="$(cat ./* | wc -c)"\n'''
SCAN = 'gitleaks dir . --gitleaks-ignore-path "$repo" --redact --no-banner --verbose 2>&1 | tee "$log"'
IF = re.search(r'          if ! grep -qF .*\n', open(FILES[0]).read()).group(0)
STEP = re.search(r'      - name: Scan commit and tag objects for secrets\n(?:(?!      - ).*\n)+', open(FILES[0]).read()).group(0)
COPY = 'git cat-file -p "$object"'
RANGE = '--no-object-names "$SCAN_RANGE"'
LINES = '--log-opts="${options[*]}" --redact --no-banner --verbose'
M = {
 'this PR (must pass)': [],
 '1 list inside for': [('          ' + LIST + '\n', ''), ('in $objects;', 'in $(git rev-list --objects --filter=tree:0 --no-object-names "$SCAN_RANGE");')],
 '1 list inside for, bytes tolerate empty': [('          ' + LIST + '\n', ''), ('in $objects;', 'in $(git rev-list --objects --filter=tree:0 --no-object-names "$SCAN_RANGE");'), ('$(cat ./* | wc -c)', "$(find . -type f -exec cat {} + | wc -c)")],
 '2 message only': [(COPY, 'git log -1 --format=%B "$object"')],
 '2 message only, no byte check': [(COPY, 'git log -1 --format=%B "$object"'), (IF, '')],
 '2 body after header': [(COPY, """git cat-file -p "$object" | sed '1,/^$/d'""")],
 '2 git show --format=raw': [(COPY, 'git show --no-patch --format=raw "$object"')],
 '3 no --objects': [(' --objects --filter=tree:0 --no-object-names', '')],
 '4 no --filter': [(' --filter=tree:0', '')],
 '4 filter blob:none': [('--filter=tree:0', '--filter=blob:none')],
 '5 no cd': [(CD, ''), ('$(cat ./* | wc -c)', '$(cat "$copies"/* | wc -c)'), ('gitleaks dir . ', 'gitleaks dir "$copies" ')],
 '6 no ignore path': [(' --gitleaks-ignore-path "$repo"', '')],
 '7 sequence names': [(LOOP, 'number=0; for object in $objects; do number=$((number + 1)); git cat-file -p "$object" > "$copies/$number"; done')],
 '8 always HEAD': [(RANGE, '--no-object-names HEAD')],
 '8 always --all': [(RANGE, '--no-object-names --all')],
 '8 all branches, no tags': [(RANGE, '--no-object-names $([ "$SCAN_RANGE" = --all ] && echo "--branches --remotes" || echo "$SCAN_RANGE")')],
 '9 no --redact': [(SCAN, SCAN.replace(' --redact', ''))],
 '9 || true': [(SCAN, SCAN + ' || true')],
 '9 --exit-code 0': [(SCAN, SCAN.replace('dir .', 'dir . --exit-code 0'))],
 '10 --max-count=1': [('--filter=tree:0', '--filter=tree:0 --max-count=1')],
 '10 --no-merges': [('--filter=tree:0', '--filter=tree:0 --no-merges')],
 '10 --first-parent': [('--filter=tree:0', '--filter=tree:0 --first-parent')],
 '11 step gone from workflow and table': [(STEP, '')],
 '12 no byte check': [(IF, '')],
 '12 byte check only reports': [(IF, IF.replace('; exit 1; fi', '; fi'))],
 '12 bytes counted after the scan': [(BYTES, ''), (SCAN + '\n', SCAN + '\n' + BYTES)],
 '12 only an empty scan fails': [(IF, IF.replace('! grep -qF "scanned ~$bytes bytes "', 'grep -qF "scanned ~0 bytes "'))],
 '13 job range is always the commit': [("${{ (github.event_name == 'schedule' || github.event_name == 'workflow_dispatch') && '--all' || github.sha }}", '${{ github.sha }}')],
 'S2 cat-file || true': [(COPY + ' > "$copies/$object"', COPY + ' > "$copies/$object" || true')],
 'S2 cat-file || continue': [(COPY + ' > "$copies/$object"', COPY + ' > "$copies/$object" || continue')],
 'S2 cut at 100000 bytes': [(COPY, COPY + ' | head -c 100000')],
 'S2 cut at 100000 bytes, pipe error ignored': [(COPY, '(' + COPY + ' || true) | head -c 100000')],
 'S2 last byte lost': [(COPY, COPY + ' | head -c -1')],
 'S3 objects --redact=20': [(SCAN, SCAN.replace('--redact', '--redact=20'))],
 'S3 objects --redact=80': [(SCAN, SCAN.replace('--redact', '--redact=80'))],
 'S3 lines --redact=20': [(LINES, LINES.replace('--redact', '--redact=20'))],
 'S3 lines --redact=80': [(LINES, LINES.replace('--redact', '--redact=80'))],
 'S3 lines no --redact': [(LINES, LINES.replace(' --redact', ''))],
}
def run(d, path, *args):
    r = subprocess.run(['bun', 'test', '--timeout', '60000', path, *args], cwd=d, capture_output=True, text=True, env={k: v for k, v in os.environ.items() if k != 'GITHUB_ACTIONS'})
    out = r.stdout + r.stderr
    failed = [re.sub(r' \[[\d.]+m?s\]$', '', l[7:]) for l in out.split('\n') if l.startswith('(fail)')]
    groups = {}
    for name in failed:
        key = name.split(' > ')[1] if ' > ' in name else name
        groups[key] = groups.get(key, 0) + 1
    return r.returncode, len(failed), groups, out
def measure(item, files=FILES, path='./scripts/ci/secret-scan.test.ts', args=('-t', 'objects|CI 연결')):
    name, edits = item
    if ' lines ' in name: args = ('-t', 'Scan for secrets')
    d = tempfile.mkdtemp()
    for p in ('.github', 'scripts', 'package.json'):
        s = os.path.join(repo, p); (shutil.copytree if os.path.isdir(s) else shutil.copy)(s, os.path.join(d, p))
    for f in files:
        q = os.path.join(d, f); t = open(q).read()
        for a, b in edits:
            n = t.count(a); assert n == 1 or (f == FILES[1] and n in (0, 3) and 'schedule' in a) , (name, f, a, n)
            if n == 1: t = t.replace(a, b)
        open(q, 'w').write(t)
    code, n, groups, out = run(d, path, *args)
    return f"{'caught' if code else 'PASSED'} | {name} | {n} | " + '; '.join(f'{k} x{v}' for k, v in groups.items()) + ('' if n or not code else '\n' + out[-1500:])
items = [item for index, item in enumerate(M.items()) if index % shards == shard]
with ThreadPoolExecutor(4) as pool:
    for line in pool.map(measure, items): print(line, flush=True)
if shard == 0:
    print('table only:', measure(('11 step gone from workflow', [(STEP, '')]), files=FILES[:1], path='./scripts/ci/pr-check-steps.test.ts', args=()))
