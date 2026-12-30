import subprocess,re
F='apps/web/src/shared/form-text-field.tsx';A='apps/web/src/features/auth/'
M=[('바꾸지 않음',F,'field.handleBlur}','field.handleBlur}'),
('칸의 이름 대신 입력의 name으로 고름',F,'messages[field.name]','messages[textField.name as TName]'),
('값을 defaultValue로',F,'      value={field.state.value}','      defaultValue={field.state.value}'),
('messages를 any로',F,'{ [K in TName]?: FieldMessage }','any'),
('state.value를 unknown으로',F,'state: { value: string; meta','state: { value: any; meta'),
('메서드로 적음',F,'handleChange: (value: string) => void','handleChange(value: string): void'),
('문구 묶음의 칸을 반드시 적게 함',F,'[K in TName]?:','[K in TName]:'),
('로그인 비밀번호 빈 문구 뺌',A+'login-screen.tsx','      min_length: t.auth.login.passwordRequired,\n',''),
('새 비밀번호 짧음 문구 뺌',A+'settings-security.tsx','      min_length: t.settings.security.changePassword.newTooShort({ min: MIN_PASSWORD_LENGTH }),\n',''),
]
def sh(c):
    r=subprocess.run(['timeout','400','bash','-c','cd apps/web;'+c],capture_output=True,text=True); return r.returncode,r.stdout+r.stderr
for n,f,a,b in M:
    src=open(f).read(); assert a in src,n
    open(f,'w').write(src.replace(a,b,1)); tc,to=sh('tsc --noEmit'); vc,vo=sh('vitest run src/shared src/features/auth'); open(f,'w').write(src)
    print('## [mut]','잡음' if tc or vc else '살아남음',n,'| tsc',[l[:260] for l in to.splitlines() if 'error' in l][:4],'| test',[x[-60:] for x in sorted(set(re.findall(r'FAIL\s+(.*)',vo)))],flush=True)
