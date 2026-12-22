import concurrent.futures as cf, os, re, shutil, subprocess, sys, tempfile, time
repo = os.getcwd()
W = '.github/workflows/secrets.yml'
T = '.github/pr-tool-steps.yml'
CMD = 'gitleaks detect --source . --log-opts="$SCAN_RANGE" --redact --no-banner --verbose'
L1 = '          errors="$(git log -p -U0 "$SCAN_RANGE" 2>&1 > /dev/null || echo "git log: exit $?")"\n'
L2 = '          if [ -n "$errors" ]; then echo "$errors"; exit 1; fi\n'
PRE = L1 + L2
WEEK = "(github.event_name == 'schedule' || github.event_name == 'workflow_dispatch') && '--all' || 'HEAD'"
SETUP = "      - uses: oven-sh/setup-bun@0c5077e51419868618aeaa5fe8019c62421857d6 # v2.2.0\n        with:\n          bun-version-file: package.json\n"

def rep(a, b):
    def f(s):
        assert a in s, a
        return s.replace(a, b, 1)
    return f
def cmd(b): return rep(CMD, b)
def opts(b): return cmd(CMD.replace('$SCAN_RANGE', b))
def move_scan(s):
    i = s.index('      - name: Scan for secrets\n'); j = s.index('      - uses: oven-sh/setup-bun')
    block = s[i:j]
    s = s[:i] + s[j:]
    k = s.index('      - name: PR workflow keys')
    return s[:k] + block + s[k:]
def drop_step(name):
    def f(s):
        i = s.index('      - name: ' + name)
        m = re.search(r'\n\n', s[i:])
        return s[:i] + (s[i + m.end():] if m else '')
    return f

BAD = {
 '01 log-opts 없음': cmd(CMD.replace(' --log-opts="$SCAN_RANGE"', '')),
 '02 두 값 맞바꿈': rep("'--all' || 'HEAD'", "'HEAD' || '--all'"),
 '03 항상 HEAD': rep('${{ ' + WEEK + ' }}', 'HEAD'),
 '03b 항상 --all': rep('${{ ' + WEEK + ' }}', '--all'),
 '04 수동만 HEAD': rep(WEEK, "github.event_name == 'schedule' && '--all' || 'HEAD'"),
 '04b 주간만 HEAD': rep(WEEK, "github.event_name == 'workflow_dispatch' && '--all' || 'HEAD'"),
 '05 HEAD~1..HEAD(식)': rep("|| 'HEAD'", "|| 'HEAD~1..HEAD'"),
 '05b HEAD~1..HEAD(명령)': opts('${SCAN_RANGE/HEAD/HEAD~1..HEAD}'),
 '06 origin/main..HEAD(명령)': opts('${SCAN_RANGE/HEAD/origin/main..HEAD}'.replace('origin/main', 'origin\\/main')),
 '07 --first-parent': opts('--first-parent $SCAN_RANGE'),
 '08 --diff-filter=A': opts('--diff-filter=A $SCAN_RANGE'),
 '09 --diff-filter=tuxdb': opts('--full-history --diff-filter=tuxdb $SCAN_RANGE'),
 '10 fetch-depth 없음': rep('          fetch-depth: 0\n', '          persist-credentials: true\n'),
 '11 push branches main': rep('  push:\n', '  push:\n    branches: [main]\n'),
 '11b push branches **': rep('  push:\n', "  push:\n    branches: ['**']\n"),
 '12 pull_request 없음': rep('  pull_request:\n', ''),
 '12b push 없음': rep('  push:\n', ''),
 '13 schedule 없음': rep("  schedule:\n    - cron: '0 0 * * 1'\n", ''),
 '13b workflow_dispatch 없음': rep('  workflow_dispatch:\n', ''),
 '14 concurrency': rep('env:\n  GITLEAKS', 'concurrency:\n  group: secrets-${{ github.ref }}\n  cancel-in-progress: true\n\nenv:\n  GITLEAKS'),
 '14b job concurrency': rep('    timeout-minutes: 10\n', '    timeout-minutes: 10\n    concurrency:\n      group: x\n      cancel-in-progress: true\n'),
 '15 gitleaks || true': cmd(CMD + ' || true'),
 '16 --redact 없음': cmd(CMD.replace(' --redact', '')),
 '18 --exit-code 0': cmd(CMD + ' --exit-code 0'),
 '19 검사를 테스트 뒤로': move_scan,
 '20 git log 없음(시안)': rep(PRE, ''),
 '21 종료 코드만 보기(9f1106a)': rep(PRE, '          git log -p -U0 "$SCAN_RANGE" > /dev/null\n'),
 '21b 표준 오류만 보기': rep(' || echo "git log: exit $?"', ' || true'),
 '21c errors를 찍지 않기': rep('echo "$errors"; ', ''),
 '21d exit 0': rep('exit 1; fi', 'exit 0; fi'),
 '21e 알리기만 하고 계속': rep('echo "$errors"; exit 1; fi', 'echo "$errors"; fi'),
 '21f stderr를 버림': rep('2>&1 > /dev/null', '> /dev/null 2>&1'),
 '22 git log가 HEAD만': rep('-U0 "$SCAN_RANGE" 2>', '-U0 HEAD 2>'),
 '22b git log가 --all만': rep('-U0 "$SCAN_RANGE" 2>', '-U0 --all 2>'),
 '23 테스트 단계 없음': drop_step('Secret scan tests'),
 '24 키 검사 단계 없음': drop_step('PR workflow keys'),
 '25 단계 검사 없음': lambda s: s[:s.index('\n      - name: PR check steps')],
 '26 job if false': rep('    timeout-minutes: 10\n', '    if: false\n    timeout-minutes: 10\n'),
 '27 검사 continue-on-error': rep('      - name: Scan for secrets\n', '      - name: Scan for secrets\n        continue-on-error: true\n'),
 '17 secrets.yml 삭제': None,
}
OK = {
 '원본': lambda s: s,
 'checkout 해시만 바꿈': rep('11d5960a326750d5838078e36cf38b85af677262', '0' * 40),
}

def run(dir, *args):
    env = {**os.environ, 'NO_COLOR': '1'}
    env.pop('GITHUB_ACTIONS', None)
    r = subprocess.run(args, cwd=dir, capture_output=True, text=True, env=env)
    out = r.stdout + r.stderr
    fails = sorted({l.split(' [')[0].replace('(fail) ', '') for l in out.split('\n') if l.startswith('(fail)')})
    return r.returncode, fails, out

def measure(item):
    name, change = item
    dir = tempfile.mkdtemp()
    for p in ('.github', 'scripts', 'deploy', 'package.json', 'bunfig.toml'):
        src = os.path.join(repo, p)
        (shutil.copytree if os.path.isdir(src) else shutil.copy)(src, os.path.join(dir, p))
    wf = os.path.join(dir, W)
    s = clean(open(wf).read())
    os.remove(os.path.join(dir, 'scripts/t242-mutations.py'))
    if change is None: os.remove(wf)
    else: open(wf, 'w').write(change(s))
    scan = run(dir, 'bun', 'test', './scripts/ci/secret-scan.test.ts')
    steps = run(dir, 'bun', 'test', './scripts/ci/pr-check-steps.test.ts')
    keys = run(dir, 'bun', 'scripts/ci/check-pr-workflow-keys.ts', '.github/workflows')
    shutil.rmtree(dir)
    return name, scan, steps, keys

def clean(s):
    return re.sub(r'      - name: Mutations \(temporary\)\n.*?\n\n', '', s, flags=re.S)

def tool(dir, *extra):
    r = subprocess.run(['gitleaks', 'detect', '--source', '.', *extra, '--redact', '--no-banner', '--no-color'], cwd=dir, capture_output=True, text=True)
    n = re.search(r'(\d+) commits scanned', r.stderr)
    return r.returncode, int(n[1]) if n else None, r.stderr

ref = {name: tool(repo, '--log-opts=' + name)[:2] for name in ('HEAD', '--all')}
print('[real] 이 저장소:', ref)
open('.gitattributes', 'w').write('*.txt foo!bar\n')
for name in ref:
    runs = [tool(repo, '--log-opts=' + name) for _ in range(10)]
    print(f'[real] 틀린 .gitattributes, {name}: 종료 코드 {sorted({r[0] for r in runs})}, 검사한 커밋 {sorted(r[1] for r in runs)}')
print(runs[-1][2])
os.remove('.gitattributes')

genv = {'PATH': os.environ['PATH'], 'GIT_CONFIG_GLOBAL': '/dev/null', 'GIT_CONFIG_NOSYSTEM': '1', 'GIT_AUTHOR_NAME': 't', 'GIT_AUTHOR_EMAIL': 't@example.com', 'GIT_COMMITTER_NAME': 't', 'GIT_COMMITTER_EMAIL': 't@example.com'}
fake = 'ghp_' + ''.join('0123456789abcdefghijklmnopqrstuvwxyz'[i * 7 % 36] for i in range(36))
for size in (5, 300):
    dir = tempfile.mkdtemp()
    g = lambda *a: subprocess.run(['git', *a], cwd=dir, env=genv, check=True, capture_output=True)
    g('init', '-q', '-b', 'main')
    def commit(file, text):
        open(os.path.join(dir, file), 'w').write(text); g('add', file); g('commit', '-qm', 'c')
    commit('leak.txt', fake + '\n')
    for i in range(size): commit(f'f{i}.txt', f'line {i}\n' * 50)
    before = tool(dir, '--log-opts=HEAD')[:2]
    commit('.gitattributes', '*.txt foo!bar\n')
    runs = [tool(dir, '--log-opts=HEAD') for _ in range(10)]
    print(f'[temp] 맨 처음 커밋의 비밀값, 뒤 커밋 {size}개: 경고 없음 {before}, 경고 있음 10번 중 놓침 {sum(r[0] == 0 for r in runs)}, 검사한 커밋 {sorted(r[1] for r in runs)}')
    shutil.rmtree(dir)

bad_result = 0
with cf.ThreadPoolExecutor(4) as pool:
    for name, scan, steps, keys in pool.map(measure, [*OK.items(), *BAD.items()]):
        caught = any(r[0] != 0 for r in (scan, steps, keys))
        expected = name in BAD
        if caught != expected: bad_result += 1
        print(f"{'ok ' if caught == expected else 'BAD'} {name} | secret-scan {len(scan[1])} (exit {scan[0]}) | pr-check-steps {len(steps[1])} (exit {steps[0]}) | keys exit {keys[0]}")
        for f in scan[1][:40]: print('      ', f)
print(f'변이 {len(BAD)}, 통과해야 하는 것 {len(OK)}, 예상과 다름 {bad_result}')
sys.exit(1 if bad_result else 0)
