import sys,subprocess
def sub(f,a,b):
    s=open(f).read(); assert a in s,(f,a); open(f,'w').write(s.replace(a,b))
for v in sys.argv[1].split('+'):
    if v!='main': subprocess.check_call(['git','apply','tmp384/'+v+'.diff'])
