exec(open('tmp120/T382.mut.py').read())
import subprocess
subprocess.check_call(['git','apply','tmp120/T382.diff'])
