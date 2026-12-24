import subprocess,sys,re
src=open('tmp316/muts.py').read().split("if sys.argv[1]=='check'")[0]; exec(src)
name,f,a,b=next(m for m in M if m[0]==sys.argv[1].replace('_',' '))
s=open(f).read(); assert s.count(a)==1; open(f,'w').write(s.replace(a,b))
o=subprocess.run('cd apps/web && timeout 400 bunx --no-install vitest run',shell=True,capture_output=True,text=True)
t=re.sub(r'\x1b\[[0-9;]*m','',o.stdout+o.stderr)
print('##',name,o.returncode,[l.strip()[:200] for l in t.splitlines() if re.match(r'\s*(Tests|FAIL)',l)][:6])
