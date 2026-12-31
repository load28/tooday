import subprocess
subprocess.check_call(['git','apply','tmp120/T383.diff'])
H='apps/web/src/shared/ui/held-enter.ts'
TEST='bun test ./scripts/signed-in-screens.test.ts'
MUTANTS=[('고침을 뺌(main과 같은 동작)',H,"key === 'Enter' && repeat","false")]
