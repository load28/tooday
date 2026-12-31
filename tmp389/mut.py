import subprocess
U='apps/web/src/shared/ui/'
H,I,B,P=U+'held-enter.ts',U+'input.tsx',U+'base-button.tsx',U+'press-button.tsx'
K="    if (isHeldEnter(event)) event.preventDefault();"
C="    onKeyDown?.(event);\n"
IK=" onKeyDown={ignoreHeldEnter(onKeyDown)}"
M=[
('Input만 고침을 뺌',I,IK,' onKeyDown={onKeyDown}'),
('BaseButton만 고침을 뺌',B,"onKeyDown={ignoreHeldEnter(onKeyDown)}","onKeyDown={onKeyDown}"),
('PressButton만 고침을 뺌',P,"        if (isHeldEnter(event)) event.preventDefault();\n        else if","        if"),
('Input에서 부르는 쪽을 안 이음',I,IK,' onKeyDown={ignoreHeldEnter(undefined)}'),
('BaseButton에서 부르는 쪽을 안 이음',B,"onKeyDown={ignoreHeldEnter(onKeyDown)}","onKeyDown={ignoreHeldEnter(undefined)}"),
('Input에서 부르는 쪽이 덮어씀',I,IK,IK+' {...(onKeyDown && { onKeyDown })}'),
('모든 Enter를 막음',H,K,"    if (event.key === 'Enter') event.preventDefault();"),
('되풀이된 모든 키를 막음',H,K,"    if (event.repeat) event.preventDefault();"),
('전파만 막음',H,K,"    if (isHeldEnter(event)) event.stopPropagation();"),
('공용 함수가 부르는 쪽을 안 부름',H,C,''),
('되풀이된 것은 부르는 쪽에 안 알림',H,C+K,"    if (isHeldEnter(event)) event.preventDefault();\n    else onKeyDown?.(event);"),
('되풀이된 것만 부르는 쪽에 알림',H,C+K,"    if (isHeldEnter(event)) {\n      event.preventDefault();\n      onKeyDown?.(event);\n    }"),
]
for name,f,old,new in M:
    src=open(f).read(); assert src.count(old)==1,(name,src.count(old))
    open(f,'w').write(src.replace(old,new))
    r=subprocess.run('cd apps/web && vitest run src/shared/ui',shell=True,capture_output=True,text=True)
    open(f,'w').write(src)
    bad=sorted({l.strip()[-90:] for l in r.stdout.splitlines()+r.stderr.splitlines() if ' FAIL ' in l})
    print(f"## [mut] {'잡음' if r.returncode else '살아남음'}: {name} | {len(bad)} | {' // '.join(bad[:4])}",flush=True)
