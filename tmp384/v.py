import sys,subprocess
F=['apps/web/src/features/projects/project-detail-screen.styles.ts','apps/web/src/features/projects/project-detail-screen.tsx']
S=F[0]
def sub(f,a,b):
    s=open(f).read(); assert a in s,(f,a); open(f,'w').write(s.replace(a,b))
v=sys.argv[1]
if v=='main': subprocess.check_call(['git','fetch','-q','--depth=1','origin','ebf51fdd47f5075144653c91d3d4651df695ec21']); subprocess.check_call(['git','checkout','ebf51fdd47f5075144653c91d3d4651df695ec21','--',*F])
if v in ('nounit','nounit-always'): sub(S,'1lh','1zz')
if v=='nounit-always': sub(S,"{ default: null, '@supports (height: 1zz)': 'auto' }","'auto'")
if v=='onlyheight':
    sub(S,"{ default: null, '@supports (height: 1lh)': 'auto' }","'auto'"); sub(S,'`auto max(${sizeVars.tapLg}, calc(1lh + 2 * ${space.xl}))`',"{ default: null, '@supports (height: 1zz)': `auto max(${sizeVars.tapLg}, calc(1zz + 2 * ${space.xl}))` }")
