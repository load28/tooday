import sys,subprocess,os
def sub(f,a,b):
    s=open(f).read(); assert a in s,(f,a); open(f,'w').write(s.replace(a,b))
S='apps/web/src/features/projects/project-detail-screen.styles.ts'
for v in sys.argv[1].split('+'):
    if v=='cv': sub(S,"row: { width: '100%' }","row: { width: '100%', contentVisibility: 'auto', containIntrinsicBlockSize: 'auto 48px' }")
    elif v!='main': subprocess.check_call(['git','apply','tmp120/'+v+'.diff'])
