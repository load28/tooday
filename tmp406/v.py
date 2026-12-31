import sys,subprocess
F=['apps/web/src/features/projects/project-detail-screen.styles.ts','apps/web/src/features/projects/project-detail-screen.tsx']
v=sys.argv[1]
if v=='main':
    subprocess.check_call(['git','fetch','-q','--depth=1','origin','ebf51fdd47f5075144653c91d3d4651df695ec21']); subprocess.check_call(['git','checkout','ebf51fdd47f5075144653c91d3d4651df695ec21','--',*F])
if v=='nolh':
    s=open(F[0]).read(); assert '1lh' in s; open(F[0],'w').write(s.replace('1lh','1zz'))
