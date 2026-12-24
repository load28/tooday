import subprocess,sys,re,xml.etree.ElementTree as E
f=sys.argv[1]
subprocess.run(['bun','test',f'./src/{f}.test.ts','--reporter=junit','--reporter-outfile=/tmp/e.xml'],cwd='apps/bff',capture_output=True)
names=sorted({t.get('name') for t in E.parse('/tmp/e.xml').getroot().iter('testcase')})
bad=[]
for n in names:
    r=subprocess.run(['bun','test',f'./src/{f}.test.ts','-t',re.escape(n)+'$'],cwd='apps/bff',capture_output=True,text=True)
    m=re.search(r'^ *(\d+) pass',r.stderr,re.M)
    if r.returncode or not m or m[1]=='0': bad.append((n,r.returncode,m and m[1]))
print(f,'names',len(names),'bad',bad)
