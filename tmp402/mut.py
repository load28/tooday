import subprocess,sys,shlex
B='apps/web/src/shared/ui/base-button.tsx';P='apps/web/src/shared/ui/press-button.tsx';H='apps/web/src/shared/ui/held-enter.ts'
WEB='cd apps/web; vitest run src/shared/ui src/features src/app/new-task-leave.test.tsx'
S='bun test ./scripts/signed-in-screens.test.ts'
IF="if (isHeldEnter(event)) event.preventDefault();"
U=[('바꾸지 않음',H,"&& repeat","&& repeat"),
('BaseButton만 고침',P,IF+"\n        else if","if"),
('PressButton만 고침',B,IF,""),
('누름은 막고 효과는 시작',P,IF+"\n        else if",IF+"\n        if"),
('효과만 막음',P,IF+"\n        else if (event.key === 'Enter')","if (event.key === 'Enter' && !event.repeat)"),
('모든 Enter를 막음',H,"key === 'Enter' && repeat","key === 'Enter'"),
('되풀이된 모든 키를 막음',H,"key === 'Enter' && repeat","repeat"),
('부르는 쪽을 안 부름 BaseButton',B,"onKeyDown?.(event);",""),
('부르는 쪽을 안 부름 PressButton',P,"onKeyDown?.(event);",""),
('전파만 막음 BaseButton',B,"event.preventDefault();","event.stopPropagation();"),
('전파만 막음 PressButton',P,"event.preventDefault();","event.stopPropagation();"),
('되풀이된 Enter에 부르는 쪽을 안 부름 BaseButton',B,"onKeyDown?.(event);","if (!isHeldEnter(event)) onKeyDown?.(event);"),
('되풀이된 Enter에 부르는 쪽을 안 부름 PressButton',P,"onKeyDown?.(event);","if (!isHeldEnter(event)) onKeyDown?.(event);"),
('rest가 처리를 덮음 BaseButton',B,"onKeyDown, ...rest }","...rest }"),
('링크가 된 단추만 빠뜨림',B,"if (isHeldEnter(event))","if (!asChild && isHeldEnter(event))"),
('링크가 된 단추만 막음',B,"if (isHeldEnter(event))","if (asChild && isHeldEnter(event))"),
('막은 뒤 부르는 쪽을 부름 BaseButton',B,"onKeyDown?.(event);\n        "+IF,IF+"\n        onKeyDown?.(event);"),
('막은 뒤 부르는 쪽을 부름 PressButton',P,"onKeyDown?.(event);\n        "+IF+"\n        else if (event.key === 'Enter')","if (isHeldEnter(event)) event.preventDefault();\n        onKeyDown?.(event);\n        if (event.key === 'Enter' && !event.repeat)"),
('부르는 쪽이 처음 Enter를 막으면 효과 없음',P,"else if (event.key === 'Enter')","else if (event.key === 'Enter' && !event.defaultPrevented)"),
('처음 Enter의 효과가 사라짐',P,"else if (event.key === 'Enter')","else if (false)"),
]
C=[('바꾸지 않음',H,"&& repeat","&& repeat"),
('고침을 뺌',H,"key === 'Enter' && repeat","false"),
('BaseButton만 고침',P,IF+"\n        else if","if"),
('되풀이된 키를 보내지 않음','scripts/chrome.ts',"await enterDown(true)","await Promise.resolve()"),
('되풀이 표시 없이 보냄','scripts/chrome.ts',"await enterDown(true)","await enterDown(false)")]
M,T=(U,WEB) if sys.argv[1]=='unit' else (C,S)
k,n=map(int,sys.argv[2].split('/'))
for i,(name,f,a,b) in enumerate(M):
    if i%n!=k: continue
    s=open(f).read()
    if a not in s: print('## 못 찾음:',name); continue
    t=s.replace(a,b)
    if name.startswith('rest가'): t=t.replace("onKeyDown?.(event);","")
    open(f,'w').write(t)
    r=subprocess.run('timeout -k 5 400 bash -c '+shlex.quote(T),shell=True,capture_output=True,text=True,errors='replace')
    open(f,'w').write(s)
    o=r.stdout+r.stderr; bad=sorted({l.strip()[-130:] for l in o.splitlines() if ' FAIL ' in l or '(fail)' in l})
    print(f"## {'잡음' if r.returncode else '통과'}({r.returncode}): {name} | {len(bad)} | {' // '.join(bad[:8])}",flush=True)
