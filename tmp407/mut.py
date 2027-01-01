import subprocess,sys,shlex
W='apps/web/src/'
CP=W+'features/auth/change-password-sheet.tsx';DA=W+'features/auth/delete-account-sheet.tsx';LG=W+'features/auth/login-screen.tsx'
IN=W+'shared/ui/input.tsx';TF=W+'shared/ui/text-field.tsx'
TEST='cd apps/web && vitest run src/features/auth src/shared'
TSC='tsc --noEmit -p apps/web'
M=[
('바꾸지 않음',[(IN,"type=\"password\"","type=\"password\"")]),
('새 칸만 고침(현재 칸 옛 칸)',[(CP,"""              <FormPasswordField
                field={field}
                messages={messages}
                label={t.settings.security.currentPassword}
                size="xl"
                name="current-password\"""","""              <FormTextField
                field={field}
                messages={messages}
                label={t.settings.security.currentPassword}
                size="xl"
                type="password"
                maxLength={MAX_LOGIN_PASSWORD_LENGTH}
                name="current-password\""""),(CP,"import { FormPasswordField }","import { FormPasswordField, FormTextField }")]),
('계정 삭제만 안 고침',[(DA,"""<FormPasswordField
                    field={field}""","""<FormTextField
                    type="password"
                    maxLength={MAX_LOGIN_PASSWORD_LENGTH}
                    field={field}"""),(DA,"import { FormPasswordField }","import { FormTextField }")]),
('로그인만 옛 칸',[(LG,"""<FormPasswordField
                field={field}""","""<FormTextField
                type="password"
                field={field}""")]),
('비밀번호 입력이 상한을 받아 넘김',[(IN,"'type' | 'maxLength' | 'autoComplete'","'type' | 'autoComplete'"),(CP,'name="new-password"','name="new-password"\n                maxLength={MAX_PASSWORD_LENGTH}')]),
('비밀번호 입력이 스스로 상한을 검',[(IN,'type="password" />','type="password" maxLength={128} />')]),
('Input의 type에 password를 더함',[(IN,"'text' | 'email' | 'number' | 'time'","'text' | 'email' | 'number' | 'time' | 'password'")]),
('Input의 type을 좁히지 않음',[(IN,"Omit<InputElementProps, 'type'> & { type?: InputType }","InputElementProps")]),
('자동 완성 이름을 넓힘',[(IN,"autoComplete: 'current-password' | 'new-password';","autoComplete: string;")]),
('글자 칸이 상한을 넘기지 않음',[(TF,"<Input size={size} {...inputProps} />","<Input size={size} {...inputProps} maxLength={undefined} />")]),
('비밀번호 칸이 가려지지 않음',[(IN,'<InputElement {...props} type="password" />','<InputElement {...props} />')]),
]
for name,edits in M:
    saved={}
    ok=True
    for f,a,b in edits:
        if f not in saved: saved[f]=open(f).read()
        cur=open(f).read()
        if a not in cur: print('## 못 찾음:',name,f,a[:40]); ok=False; break
        open(f,'w').write(cur.replace(a,b,1))
    if ok:
        t=subprocess.run(TSC,shell=True,capture_output=True,text=True,errors='replace')
        terr=[l for l in (t.stdout+t.stderr).splitlines() if 'error TS' in l]
        r=subprocess.run('timeout -k 5 400 bash -c '+shlex.quote(TEST),shell=True,capture_output=True,text=True,errors='replace')
        o=r.stdout+r.stderr; bad=sorted({l.strip()[-120:] for l in o.splitlines() if ' FAIL ' in l or '×' in l})
        print(f"## {name} | tsc {'잡음' if t.returncode else '통과'}({len(terr)}): {' // '.join(x[-110:] for x in terr[:4])} | vitest {'잡음' if r.returncode else '통과'}({len(bad)}): {' // '.join(bad[:6])}",flush=True)
    for f,s in saved.items(): open(f,'w').write(s)
