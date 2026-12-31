import sys,subprocess
F=['apps/web/src/features/projects/project-detail-screen.styles.ts','apps/web/src/features/projects/project-detail-screen.tsx']
S=F[0]
def sub(f,a,b):
    s=open(f).read(); assert a in s,(f,a); open(f,'w').write(s.replace(a,b))
v=sys.argv[1]
if v=='main': subprocess.check_call(['git','checkout','ebf51fd','--',*F])
if v=='noauto': sub(S,'`auto ${sizeVars.tapLg}`','sizeVars.tapLg')
if v=='noname': sub(F[1],"            aria-label={`${task.title} ${task.startAt}`}\n","")
