import subprocess,sys,re
exec(open('tmp319/list.py').read())
part,of=int(sys.argv[1]),int(sys.argv[2]); left=[]
def run():
  o=subprocess.run(TEST,shell=True,capture_output=True,text=True,timeout=300); t=o.stdout+o.stderr
  return o.returncode, sorted(set(re.findall(r'^\(fail\) (.*?)(?: \[|$)',t,re.M))), t
if part==0:
  c,f,t=run(); print('## 기준',c,re.findall(r'\d+ (?:pass|fail)',t),f[:3])
for i,(n,p,a,b) in enumerate(MUTANTS):
  if i%of!=part: continue
  s=open(p).read(); assert s.count(a)==1,(n,s.count(a)); open(p,'w').write(s.replace(a,b)); c,f,_=run(); open(p,'w').write(s)
  print('##','잡음' if c else '남음',n,len(f),(f or [''])[0][-110:],flush=True)
