import subprocess,re,sys
k,n=map(int,sys.argv[1].split('/'))
F='apps/web/src/shared/form-text-field.tsx';S='apps/web/src/features/auth/signup-screen.tsx'
M=[('바꾸지 않음',F,'field.handleBlur}','field.handleBlur}'),
('떠날 때를 안 알림',F,'      onBlur={field.handleBlur}\n',''),
('오류를 안 보임',F,'      error={fieldErrorMessage(field.state.meta.errors, messages[field.name])}\n',''),
('값을 안 넣음',F,'      value={field.state.value}\n',''),
('바뀐 글자를 안 알림',F,'      onChange={(event) => field.handleChange(event.currentTarget.value)}\n',''),
('속성을 안 전함',F,'      {...textField}\n','      label={textField.label}\n'),
('화면의 문구를 안 씀',F,', messages[field.name])',')'),
('문구 묶음의 첫 문구를 씀',F,'messages[field.name])','Object.values<FieldMessage | undefined>(messages)[0])'),
('아무 칸이나 받음(handleChange)',F,'handleChange: (value: string) => void','handleChange: (value: never) => void'),
('아무 칸이나 받음(메서드로 적음)',F,'handleChange: (value: string) => void','handleChange(value: string): void'),
('문구 묶음을 아무거나 받음',F,'{ [K in TName]?: FieldMessage }','Record<string, FieldMessage | undefined>'),
('가입 이름 문구에 이메일 문구를 적음',S,'min_length: t.auth.signup.nameRequired','min_length: t.auth.signup.emailInvalid'),
('가입 이름 문구를 뺌',S,'    name: { min_length: t.auth.signup.nameRequired, max_length: t.auth.name.tooLong({ max: MAX_NAME_LENGTH }) },\n',''),
('가입 이름의 빈 문구만 뺌',S,'min_length: t.auth.signup.nameRequired, ',''),
]
def sh(c):
    r=subprocess.run(['timeout','300','bash','-c','cd apps/web;'+c],capture_output=True,text=True); return r.returncode,r.stdout+r.stderr
for i,(n_,f,a,b) in enumerate(M):
    if i%n!=k: continue
    src=open(f).read()
    if a not in src: print('## [mut] 못 찾음',n_); continue
    open(f,'w').write(src.replace(a,b,1))
    tc,to=sh('tsc --noEmit'); vc,vo=sh('vitest run src/shared/form-text-field.test.tsx src/features/auth/signup-screen.test.tsx')
    open(f,'w').write(src)
    fails=sorted(set(re.findall(r'FAIL\s+(.*)',vo)))
    print(f"## [mut] {'잡음' if tc or vc else '살아남음'}: {n_} | tsc {tc} {[l[:110] for l in to.splitlines() if 'error' in l][:2]} | test {vc} {[x[-60:] for x in fails]}",flush=True)
