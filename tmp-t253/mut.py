import subprocess
import sys

A = 'apps/bff/src/platform/db/app-login.ts'
B = 'deploy/k8s/base/bff.yaml'
J = 'deploy/k8s/base/bff-migrate-job.yaml'
K = 'deploy/k8s/overlays/production/kustomization.yaml'
ADMIN = "      and not exists (select from pg_auth_members m where m.member = r.oid and m.admin_option)\n"
OWNER_REF = "            - secretRef:\n                name: bff-migrate-secrets\n"
APP_REF = "            - secretRef:\n                name: bff-secrets\n"


def patch(kind, name, secret):
    return f'''patches:
  - target:
      kind: {kind}
      name: {name}
    patch: |-
      - op: add
        path: /spec/template/spec/containers/0/envFrom/-
        value:
          secretRef:
            name: {secret}
'''


BFF = {
    'baseline': [],
    'no-admin-option-check': [(A, ADMIN, '')],
    'no-assert': [(A, '    await assertOnlyAppRole(tx, user);\n', '')],
    'no-transaction': [(A, 'await db.transaction().execute(async (tx) => {', 'await db.connection().execute(async (tx) => {')],
}
RENDER = {
    'baseline': [],
    'app-init-container-owner': [(B, '      containers:\n', '      initContainers:\n        - name: init\n          image: tooday-bff\n          envFrom:\n' + OWNER_REF + '      containers:\n')],
    'app-second-container-owner': [(B, '      containers:\n', '      containers:\n        - name: side\n          image: tooday-bff\n          envFrom:\n' + OWNER_REF)],
    'overlay-patch-app-owner': [(K, 'patches:\n', patch('Deployment', 'bff', 'bff-migrate-secrets'))],
    'overlay-patch-job-app-secret': [(K, 'patches:\n', patch('Job', 'bff-migrate', 'bff-secrets'))],
    'app-owner-ref': [(B, APP_REF, APP_REF + OWNER_REF)],
    'job-old-secret': [(J, OWNER_REF, APP_REF)],
    'job-other-key': [(J, 'key: DATABASE_URL', 'key: BFF_JWT_SECRET')],
}
BFF_TEST = 'cd apps/bff && bun test src/platform/db/app-login.test.ts'
RENDER_TEST = '''kustomize build deploy/k8s/overlays/production > $RUNNER_TEMP/mut.yaml || exit 9
bun scripts/ci/check-workload-config-references.ts $RUNNER_TEMP/mut.yaml $RUNNER_TEMP/kubernetes-openapi.json > /dev/null; echo "references exit $?"
bun scripts/ci/check-workload-secrets.ts $RUNNER_TEMP/mut.yaml'''
mutations, command = {'bff': (BFF, BFF_TEST), 'render': (RENDER, RENDER_TEST)}[sys.argv[1]]
for name, changes in mutations.items():
    originals = {path: open(path).read() for path, _, _ in changes}
    for path, old, new in changes:
        assert originals[path].count(old) == 1, (name, originals[path].count(old))
        open(path, 'w').write(originals[path].replace(old, new))
    result = subprocess.run(['bash', '-c', command], capture_output=True, text=True)
    print(f'== {name}: exit {result.returncode}')
    for line in sorted({line.split(' [')[0] for line in (result.stdout + result.stderr).splitlines() if line.startswith(('(fail)', '::error', 'references', ' ')) and ('fail' in line or 'error' in line or 'references' in line or 'pass' in line)}):
        print('   ', line[:420])
    sys.stdout.flush()
    for path, text in originals.items():
        open(path, 'w').write(text)
