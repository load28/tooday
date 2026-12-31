exec(open('tmp120/T382.mut.py').read())
MUTANTS=[MUTANTS[0],MUTANTS[2],MUTANTS[3],('이미 끊긴 요청도 자리를 잡음',E,'    if (c.req.raw.signal.aborted) return c.body(null);\n','')]
import subprocess
subprocess.check_call(['git','apply','tmp120/T382.diff'])
