import subprocess
import sys

TEST = 'apps/bff/src/modules/auth/adapters/adapters.test.ts'
STORES = {
    'sql': ('apps/bff/src/modules/auth/adapters/sql.ts', 'row', 'row?.password_hash ?? null'),
    'memory': ('apps/bff/src/modules/auth/adapters/memory.ts', 'record', 'passwordHash'),
}
CHEAP_HASH = subprocess.run(
    ['bun', '-e', "console.log(await Bun.password.hash('x', { algorithm: 'argon2id', memoryCost: 8, timeCost: 1 }))"],
    capture_output=True,
    text=True,
    check=True,
).stdout.strip()


def mutations(found, stored):
    call = f'    const valid = await verifyPasswordUniformly(password, {stored}, this.hasher);\n'
    missing = lambda body: f'    if (!{found}) {{\n{body}      return null;\n    }}\n' + call
    other_hash = lambda value: call.replace(stored, f'{found} ? {stored} : {value}')
    return call, {
        'early-return': missing(''),
        'empty-hash': other_hash("''"),
        'other-hash': other_hash(f"'{CHEAP_HASH}'"),
        'not-awaited': missing('      void verifyPasswordUniformly(password, null, this.hasher).catch(() => {});\n'),
        'swallow': missing('      await verifyPasswordUniformly(password, null, this.hasher).catch(() => false);\n'),
        'unbounded': missing('      await verifyPasswordUniformly(password, null);\n'),
        'twice': f'    if (!{found}) await verifyPasswordUniformly(password, null, this.hasher);\n' + call,
        'missing-extra-hash': f'    if (!{found}) await this.hasher.hash(password);\n' + call,
        'missing-fixed-password': call.replace('Uniformly(password,', f"Uniformly({found} ? password : 'fixed',"),
        'wrong-extra-verify': call + f'    if ({found} && !valid) await verifyPasswordUniformly(password, null, this.hasher);\n',
        'wrong-extra-hash': call + f'    if ({found} && !valid) await this.hasher.hash(password);\n',
        'found-extra-verify': f'    if ({found}) await verifyPasswordUniformly(password, null, this.hasher);\n' + call,
        'success-extra-verify': call + f'    if ({found} && valid) await verifyPasswordUniformly(password, null, this.hasher);\n',
    }


def cases():
    yield 'baseline', None
    for store, (path, found, stored) in STORES.items():
        call, changes = mutations(found, stored)
        for name, new in changes.items():
            yield f'{store}-{name}', (path, call, new)


def run(label):
    result = subprocess.run(['bun', 'test', 'src'], cwd='apps/bff', capture_output=True, text=True)
    lines = (result.stdout + result.stderr).splitlines()
    totals = [line.strip() for line in lines if line.strip().endswith((' pass', ' fail', ' skip', ' errors'))]
    print(f'== {label}: exit {result.returncode} {totals}')
    for line in sorted({line for line in lines if line.startswith('(fail)')}):
        print('   ', line)
    sys.stdout.flush()


MEASURED_ON_MAIN = ('baseline', 'early-return', 'empty-hash', 'other-hash', 'not-awaited', 'swallow', 'unbounded', 'twice')
index, count = int(sys.argv[1]), int(sys.argv[2])
new_test = open(TEST).read()
old_tests = {
    revision: subprocess.run(['git', 'show', f'{revision}:{TEST}'], capture_output=True, text=True, check=True).stdout
    for revision in ('326f93e', 'a31f51b')
}
for position, (name, change) in enumerate(cases()):
    if position % count != index:
        continue
    if change is not None:
        path, old, new = change
        original = open(path).read()
        assert original.count(old) == 1, name
        assert old != new, name
        open(path, 'w').write(original.replace(old, new))
    if not name.endswith(MEASURED_ON_MAIN):
        for revision, old_test in old_tests.items():
            open(TEST, 'w').write(old_test)
            run(f'{name} [{revision}]')
    open(TEST, 'w').write(new_test)
    run(f'{name} [T254]')
    if change is not None:
        open(path, 'w').write(original)
