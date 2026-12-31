import sys,subprocess
F=['apps/web/src/features/projects/project-detail-screen.styles.ts','apps/web/src/features/projects/project-detail-screen.tsx']
v=sys.argv[1]
if v=='nolh':
    s=open(F[0]).read(); assert '1lh' in s; open(F[0],'w').write(s.replace('1lh','1zz'))

if v=='T384':
    subprocess.check_call(['git','apply','tmp406/pr.diff'])
