import subprocess
U='apps/web/src/shared/ui/'
H,I,B,P=U+'held-enter.ts',U+'input.tsx',U+'base-button.tsx',U+'press-button.tsx'
L="        if (isHeldEnter(event) && !compositionJustEnded.current) event.preventDefault();\n"
S="        compositionJustEnded.current = true;\n"
X="        compositionJustEnded.current = false;\n"
C="        onKeyDown?.(event);\n"
M=[
('고침을 뺌',I,L,''),
('조합이 끝난 것을 기억 안 함',I,S,''),
('기억을 안 지움',I,X,''),
('Enter에서만 지움',I,X,"        if (event.key === 'Enter') compositionJustEnded.current = false;\n"),
('되풀이된 Enter에서만 지움',I,X,"        if (isHeldEnter(event)) compositionJustEnded.current = false;\n"),
('되풀이가 아닌 키에서만 지움',I,X,"        if (!event.repeat) compositionJustEnded.current = false;\n"),
('판단 앞에서 지움',I,L+X,X+L),
('조합이 시작될 때 기억함',I,"onCompositionEnd={(event) => {\n        onCompositionEnd?.(event);","onCompositionStart={(event) => {\n        onCompositionEnd?.(event);"),
('직전 keydown의 isComposing으로 기억함',I,X,"        compositionJustEnded.current = event.nativeEvent.isComposing;\n"),
('조합 뒤에는 새 Enter를 막음',I,L,"        if (isHeldEnter(event) !== compositionJustEnded.current && event.key === 'Enter') event.preventDefault();\n"),
('모든 Enter를 막음',I,"isHeldEnter(event) &&","event.key === 'Enter' &&"),
('되풀이된 모든 키를 막음',I,"isHeldEnter(event) &&","event.repeat &&"),
('전파만 막음',I,"event.preventDefault()","event.stopPropagation()"),
('부르는 쪽의 onKeyDown을 안 부름',I,C,''),
('부르는 쪽의 onCompositionEnd를 안 부름',I,"        onCompositionEnd?.(event);\n",''),
('되풀이된 것은 부르는 쪽에 안 알림',I,C,"        if (!event.repeat) onKeyDown?.(event);\n"),
('부르는 쪽이 덮어씀',I,"      {...stylex.props(base.root, ...look, sx)}\n    />","      {...(onKeyDown && { onKeyDown })}\n      {...stylex.props(base.root, ...look, sx)}\n    />"),
('BaseButton만 고침을 뺌',B,"        if (isHeldEnter(event)) event.preventDefault();\n",''),
]
for name,f,old,new in M:
    src=open(f).read(); assert src.count(old)==1,(name,src.count(old))
    open(f,'w').write(src.replace(old,new))
    r=subprocess.run('cd apps/web && vitest run src/shared/ui',shell=True,capture_output=True,text=True)
    open(f,'w').write(src)
    bad=sorted({l.strip()[-90:] for l in r.stdout.splitlines()+r.stderr.splitlines() if ' FAIL ' in l})
    print(f"## [mut] {'잡음' if r.returncode else '살아남음'}: {name} | {len(bad)} | {' // '.join(bad[:4])}",flush=True)
