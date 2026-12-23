import subprocess,re,sys
F='apps/web/src/features/auth/settings-security.tsx';U='packages/shared/src/auth.ts';C='packages/shared/src/account.ts'
WEB="cd apps/web && bunx vitest run src/features/auth/settings-security.test.tsx"
SH="cd packages/shared && bun test src"
def nth(s,a,b,n):
    p=-1
    for _ in range(n): 
        p=s.find(a,p+1)
        if p<0: return None
    return s[:p]+b+s[p+len(a):]
ms=[
('기준: 바꾸지 않음',F,'','',0,WEB),
('삭제 성공: 시트만 닫고 비우지 않기',F,"            resetAndClose();\n            return","            setStep('closed');\n            return",1,WEB),
('삭제 성공: 요청만 비우고 폼은 두기',F,"            resetAndClose();\n            return","            deleteAccount.reset();\n            setStep('closed');\n            return",1,WEB),
('삭제 성공: 값만 비우고 제출 횟수는 두기(옛 동작)',F,"            resetAndClose();\n            return","            form.setFieldValue('password', '');\n            setStep('closed');\n            return",1,WEB),
('변경 성공: 시트만 닫고 비우지 않기',F,"            resetAndClose();\n            onDone","            setOpen(false);\n            onDone",1,WEB),
('변경 성공: 폼만 비우고 요청은 두기',F,"            resetAndClose();\n            onDone","            form.reset();\n            setOpen(false);\n            onDone",1,WEB),
('변경: 기본 제출을 막지 않기',F,"          event.preventDefault();\n","",1,WEB),
('삭제: 기본 제출을 막지 않기',F,"              event.preventDefault();\n","",1,WEB),
('삭제: 제출 전에도 입력마다 검증',F,"validationLogic: revalidateLogic(),","validationLogic: revalidateLogic({ mode: 'change' }),",2,WEB),
('삭제: 제출 전에 blur로 검증',F,"validationLogic: revalidateLogic(),","validationLogic: revalidateLogic({ mode: 'blur' }),",2,WEB),
('변경: 제출 전에 blur로 검증',F,"validationLogic: revalidateLogic(),","validationLogic: revalidateLogic({ mode: 'blur' }),",1,WEB),
('변경: 제출 뒤 blur에만 검증',F,"validationLogic: revalidateLogic(),","validationLogic: revalidateLogic({ modeAfterSubmission: 'blur' }),",1,WEB),
('변경: 로딩을 빼기',F,"loading={isSubmitting}","loading={false}",1,WEB),
('삭제: 로딩을 빼기',F,"loading={isSubmitting}","loading={false}",2,WEB),
('삭제: 서버 오류를 보이지 않기',F,"{deleteAccount.isError ? (","{false ? (",1,WEB),
('변경: 오류 문구의 role 빼기',F,' role="alert"','',1,WEB),
('삭제: 오류 문구의 role 빼기',F,' role="alert"','',3,WEB),
('삭제: 두 문구를 변경 시트 것으로',F,"min_length: t.settings.security.deleteAccount.passwordRequired","min_length: t.settings.security.changePassword.currentRequired",1,WEB),
('변경: 새 비밀번호 입력을 보이게',F,'type="password"\n                name="new-password"','type="text"\n                name="new-password"',1,WEB),
('변경: 요청과 폼을 비우지만 시트는 두기',F,"    form.reset();\n    setOpen(false);","    form.reset();",1,WEB),
('삭제: 스키마 대신 새 비밀번호 규칙',F,"validators: { onDynamic: deleteAccountRequestSchema }","validators: { onDynamic: deleteAccountRequestSchema, onSubmit: ({ value }) => (value.password.length < 8 ? 'short' : undefined) }",1,WEB),
('변경: 스키마 위에 짧은 현재 비밀번호 거절',F,"validators: { onDynamic: changePasswordRequestSchema }","validators: { onDynamic: changePasswordRequestSchema, onSubmit: ({ value }) => (value.currentPassword.length < 8 ? 'short' : undefined) }",1,WEB),
('공용: 한도를 바이트로 세기',U,"newPasswordSchema = v.pipe(v.string(), v.minLength(MIN_PASSWORD_LENGTH), v.maxLength(MAX_PASSWORD_LENGTH))","newPasswordSchema = v.pipe(v.string(), v.minBytes(MIN_PASSWORD_LENGTH), v.maxBytes(MAX_PASSWORD_LENGTH))",1,SH),
('공용: 하한과 상한에 같은 길이',U,"v.minLength(1), v.maxLength(MAX_LOGIN_PASSWORD_LENGTH)","v.minLength(1), v.maxLength(MAX_LOGIN_PASSWORD_LENGTH - 1)",1,SH),
('공용: 정규화하기',U,"existingPasswordSchema = v.pipe(v.string(),","existingPasswordSchema = v.pipe(v.string(), v.normalize(),",1,SH),
]
i,n=int(sys.argv[1]),int(sys.argv[2])
for k,(name,f,a,b,c,cmd) in enumerate(ms):
    if k%n!=i: continue
    s=open(f).read(); m=s if c==0 else nth(s,a,b,c)
    if m is None: print('MISS',name,flush=True); continue
    open(f,'w').write(m)
    r=subprocess.run(cmd,shell=True,capture_output=True,text=True)
    open(f,'w').write(s)
    o=re.sub(r'\x1b\[[0-9;]*m','',r.stdout+r.stderr)
    fails=list(dict.fromkeys(re.findall(r'(?:FAIL|\(fail\)|×)\s+(.{0,120})',o)))
    print('CAUGHT' if r.returncode else 'SURVIVED',f"[{name}] exit {r.returncode} {len(fails)} {fails[:2]}",flush=True)
