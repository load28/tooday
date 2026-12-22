import base64, os, random, re, string, subprocess, tempfile
wf = open('.github/workflows/secrets.yml').read()
body = re.search(r'      - name: Scan commit and tag objects for secrets\n        run: \|\n((?:          .*\n)+)', wf).group(1)
step = tempfile.mktemp(); open(step, 'w').write(re.sub(r'^ {10}', '', body, flags=re.M))
E = {**os.environ, 'GIT_CONFIG_GLOBAL': '/dev/null', **{f'GIT_{r}_{k}': v for r in ('AUTHOR', 'COMMITTER') for k, v in (('NAME', 't'), ('EMAIL', 't@example.com'), ('DATE', '1700000000 +0000'))}}
def sh(d, *a, **k): return subprocess.run(a, cwd=d, env=E, capture_output=True, check=True, **k).stdout.decode().strip()
def repo():
    d = tempfile.mkdtemp(); sh(d, 'git', 'init', '-q', '-b', 'main'); return d
def commit(d, msg):
    raw = f"tree {sh(d, 'git', 'write-tree')}\nauthor t <t@example.com> 1700000000 +0000\ncommitter t <t@example.com> 1700000000 +0000\n\n".encode() + msg
    h = sh(d, 'git', 'hash-object', '-t', 'commit', '-w', '--stdin', '--literally', input=raw); sh(d, 'git', 'update-ref', 'refs/heads/main', h); return h, len(raw)
def run(d, rng, env={}):
    r = subprocess.run(['bash', '--noprofile', '--norc', '-eo', 'pipefail', step], cwd=d, env={**E, 'SCAN_RANGE': rng, **env}, capture_output=True); return r.returncode, (r.stdout + r.stderr).decode(errors='replace')
def tail(o): return ' | '.join(l[:150] for l in re.sub(r'\x1b\[[\d;]*m', '', o).strip().split('\n')[-3:])
def plain(d, h):
    t = tempfile.mkdtemp(); open(os.path.join(t, h), 'wb').write(subprocess.run(['git', 'cat-file', '-p', h], cwd=d, capture_output=True).stdout)
    r = subprocess.run(['gitleaks', 'dir', '.', '--redact', '--no-banner'], cwd=t, capture_output=True); return r.returncode, tail((r.stdout + r.stderr).decode())
rnd = random.Random(7)
token = 'ghp_' + ''.join(rnd.choice(string.ascii_letters + string.digits) for _ in range(36))
print('== sizes'); bad = 0; n = 0
sizes = [1, 2, 999, 1000, 1001, 4095, 4096, 4097, 99_860, 99_880, 99_890, 99_900, 99_999, 100_000, 100_001, 124_999, 125_000, 125_001, 200_000, 249_999, 250_001, 1_000_000, 1_048_576, 3_000_000] + [rnd.randrange(1, 400_000) for _ in range(60)]
for i, size in enumerate(sizes):
    alphabet = [b'ab \n', b'x', b'\n', b' \t\r\n', bytes(range(256))][i % 5]
    d = repo(); h, total = commit(d, bytes(rnd.choice(alphabet) for _ in range(size))); code, out = run(d, h); n += 1
    if code != 0 or f'scanned ~{total} bytes ' not in out: bad += 1; print('size', size, i % 5, code, tail(out))
print('cases', n, 'mismatch', bad)
print('== many small objects'); d = repo(); [commit(d, os.urandom(8).hex().encode()) for _ in range(1)]
for i in range(300): sh(d, 'git', 'commit', '-q', '--allow-empty', '-m', f'm{i}')
print(run(d, 'main')[0], tail(run(d, 'main')[1]))
print('== token after 400KB / across 100KB'); 
for pad in (400_000, 99_880, 99_850):
    d = repo(); h, _ = commit(d, b'a b\n' * (pad // 4) + token.encode() + b'\n'); c, o = run(d, h); print(pad, c, h in o, token in o, tail(o))
print('== ustar at 257'); d = repo(); head = commit(repo(), b'')[1]; h, _ = commit(d, b'a' * (257 - head) + b'ustar\x00 ' + b'\n' + token.encode() + b'\n')
print('gitleaks alone', plain(d, h)); c, o = run(d, h); print('step', c, tail(o))
print('== base64 token'); d = repo(); enc = base64.b64encode(f'key {token} end'.encode()).decode(); h, _ = commit(d, f'x {enc}\n'.encode()); c, o = run(d, h); print(c, 'raw in output', token in o, 'encoded in output', enc in o, tail(o))
print('== cat-file fails'); b = tempfile.mkdtemp(); real = subprocess.run(['which', 'git'], capture_output=True, text=True).stdout.strip()
d = repo(); h, _ = commit(d, b'a'); sh(d, 'git', 'commit', '-q', '--allow-empty', '-m', 'b')
open(b + '/git', 'w').write(f'#!/bin/bash\n[ "$1 $3" = "cat-file {h}" ] && exit 128\nexec {real} "$@"\n'); os.chmod(b + '/git', 0o755)
print(run(d, 'main', {'PATH': b + ':' + E['PATH']}))
print('== file limits'); 
for lim in (12, 20): 
    r = subprocess.run(['bash', '-c', f'ulimit -n {lim}; exec bash --noprofile --norc -eo pipefail {step}'], env={**E, 'SCAN_RANGE': '--all'}, capture_output=True); print(lim, r.returncode, tail((r.stdout + r.stderr).decode(errors="replace")))
