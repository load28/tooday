import subprocess
U='apps/web/src/shared/ui/'
H,I,B,P=U+'held-enter.ts',U+'input.tsx',U+'base-button.tsx',U+'press-button.tsx'
K="    if (isHeldEnter(event)) event.preventDefault();\n"
C="    onKeyDown?.(event);\n"
PC="        onKeyDown?.(event);\n"
PE="        if (isHeldEnter(event)) event.preventDefault();\n        else if (event.key === 'Enter') start(event.currentTarget, 'key');\n"
IK=" onKeyDown={ignoreHeldEnter(onKeyDown)}"
BK="onKeyDown={ignoreHeldEnter(onKeyDown)}"
M=[
('공용 함수의 순서를 뒤집음',H,C+K,K+C),
('PressButton의 순서를 뒤집음',P,PC+PE,PE+PC),
('Input만 고침을 뺌',I,IK,' onKeyDown={onKeyDown}'),
('BaseButton만 고침을 뺌',B,BK,'onKeyDown={onKeyDown}'),
('PressButton만 고침을 뺌',P,"        if (isHeldEnter(event)) event.preventDefault();\n        else if","        if"),
('Input에서 부르는 쪽을 안 이음',I,IK,' onKeyDown={ignoreHeldEnter(undefined)}'),
('BaseButton에서 부르는 쪽을 안 이음',B,BK,'onKeyDown={ignoreHeldEnter(undefined)}'),
('Input에서 부르는 쪽이 덮어씀',I,IK,IK+' {...(onKeyDown && { onKeyDown })}'),
('모든 Enter를 막음',H,K,"    if (event.key === 'Enter') event.preventDefault();\n"),
('되풀이된 모든 키를 막음',H,K,"    if (event.repeat) event.preventDefault();\n"),
('전파만 막음',H,K,"    if (isHeldEnter(event)) event.stopPropagation();\n"),
('공용 함수가 부르는 쪽을 안 부름',H,C,''),
('되풀이된 것은 부르는 쪽에 안 알림',H,C+K,"    if (isHeldEnter(event)) event.preventDefault();\n    else onKeyDown?.(event);\n"),
('되풀이된 것만 부르는 쪽에 알림',H,C+K,"    if (isHeldEnter(event)) {\n      onKeyDown?.(event);\n      event.preventDefault();\n    }\n"),
]
for n,f,o,_ in M: assert open(f).read().count(o)==1,n
for name,f,old,new in M:
    src=open(f).read(); assert src.count(old)==1,(name,src.count(old))
    open(f,'w').write(src.replace(old,new))
    r=subprocess.run('cd apps/web && vitest run src/shared/ui',shell=True,capture_output=True,text=True)
    open(f,'w').write(src)
    bad=sorted({l.strip()[-90:] for l in r.stdout.splitlines()+r.stderr.splitlines() if ' FAIL ' in l})
    print(f"## [mut] {'잡음' if r.returncode else '살아남음'}: {name} | {len(bad)} | {' // '.join(bad[:4])}",flush=True)
