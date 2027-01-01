import subprocess, sys, pathlib
TF = 'deploy/terraform/api-health-check.tf'
VAR = 'deploy/terraform/variables.tf'
APP = 'apps/bff/src/app.ts'
TF_MUTS = []
BFF_MUTS = []
def run_tf():
    r = subprocess.run(['terraform', 'test', '-filter=tests/api_health_check.tftest.hcl'], cwd='deploy/terraform', capture_output=True, text=True)
    return r.returncode, (r.stdout + r.stderr)
def run_bff():
    r = subprocess.run(['bun', 'test', 'src/app.test.ts', '-t', 'health'], cwd='apps/bff', capture_output=True, text=True)
    return r.returncode, (r.stdout + r.stderr)
mode = sys.argv[1]
muts, runner = (TF_MUTS, run_tf) if mode == 'tf' else (BFF_MUTS, run_bff)
results = []
for name, path, old, new in muts:
    p = pathlib.Path(path); orig = p.read_text()
    if orig.count(old) != 1:
        results.append((name, 'NOT-APPLIED')); continue
    p.write_text(orig.replace(old, new))
    code, out = runner()
    p.write_text(orig)
    results.append((name, 'caught' if code != 0 else 'MISSED'))
    if code == 0: print(out[-3000:])
for name, res in results: print(f'{res:12} {name}')
print('summary', sum(r == 'caught' for _, r in results), '/', len(results))
