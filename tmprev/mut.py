import subprocess
U='apps/web/src/shared/ui/'
H,I,B,P=U+'held-enter.ts',U+'input.tsx',U+'base-button.tsx',U+'press-button.tsx'
K="    if (isHeldEnter(event)) event.preventDefault();\n"
C="    onKeyDown?.(event);\n"
M=[('그대로',H,K,K),
('Input 고침을 뺌',I,' onKeyDown={ignoreHeldEnter(onKeyDown)}',' onKeyDown={onKeyDown}'),
('BaseButton 고침을 뺌',B,'onKeyDown={ignoreHeldEnter(onKeyDown)}','onKeyDown={onKeyDown}'),
('PressButton 고침을 뺌',P,"        if (isHeldEnter(event)) event.preventDefault();\n        else if","        if"),
('Input이 부르는 쪽을 버림',I,'ignoreHeldEnter(onKeyDown)}','ignoreHeldEnter(undefined)}'),
('모든 Enter를 막음',H,K,"    if (event.key === 'Enter') event.preventDefault();\n"),
('순서를 뒤집음',H,C+K,K+C)]
for n,f,o,w in M:
    s=open(f).read(); assert s.count(o)==1,n
    open(f,'w').write(s.replace(o,w))
    r=subprocess.run('cd apps/web && node_modules/.bin/vitest run '+('' if n=='그대로' else 'src/shared/ui/held-enter.test.tsx'),shell=True,capture_output=True,text=True)
    open(f,'w').write(s)
    print('-- ',n,'잡음' if r.returncode else '통과',[l.strip() for l in r.stdout.splitlines() if 'Tests ' in l],flush=True)
