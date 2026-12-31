import sys,subprocess
for v in sys.argv[1].split('+'):
    if v!='main': subprocess.check_call(['git','apply','tmp121/'+v+'.diff'])
