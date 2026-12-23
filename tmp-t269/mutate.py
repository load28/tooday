import re,subprocess
F='apps/web/src/features/auth/settings-security.tsx';U='packages/shared/src/auth.ts';G='apps/web/src/features/auth/signup-screen.tsx'
WEB="cd apps/web && bunx vitest run src/features/auth/settings-security.test.tsx src/features/auth/signup-screen.test.tsx"
SH="cd packages/shared && bun test src"
DEL="            resetAndClose();\n            return navigateToLogin();"
CV="validationLogic: revalidateLogic(),\n    validators: { onDynamic: changeP";DV="validationLogic: revalidateLogic(),\n    validators: { onDynamic: deleteA"
mode=lambda s,m:s.replace("revalidateLogic()","revalidateLogic({ mode: '%s' })"%m)
PD="          event.preventDefault();\n          void form";PD2="              event.preventDefault();\n              void form"
NEW="newPasswordSchema = v.pipe(v.string(), v.minLength(MIN_PASSWORD_LENGTH), v.maxLength(MAX_PASSWORD_LENGTH))"
EX="existingPasswordSchema = v.pipe(v.string(), v.minLength(1), v.maxLength(MAX_LOGIN_PASSWORD_LENGTH))"
N="v.transform((s) => s.normalize('NFC')), "
ms=[
('삭제: 성공 때 시트만 닫기',F,DEL,DEL.replace("resetAndClose()","setStep('closed')"),WEB),
('삭제: 성공 때 요청만 비우기',F,DEL,DEL.replace("resetAndClose()","deleteAccount.reset();\n            setStep('closed')"),WEB),
('삭제: 성공 때 값만 비우기',F,DEL,DEL.replace("resetAndClose()","deleteAccount.reset();\n            form.setFieldValue('password', '');\n            setStep('closed')"),WEB),
('변경: 성공 때 값만 비우기',F,"            resetAndClose();\n            onDone","            changePassword.reset();\n            form.setFieldValue('currentPassword', '');\n            form.setFieldValue('newPassword', '');\n            setOpen(false);\n            onDone",WEB),
('변경: 성공 때 시트만 닫기',F,"            resetAndClose();\n            onDone","            setOpen(false);\n            onDone",WEB),
('삭제: 제출 전 change 검증',F,DV,mode(DV,'change'),WEB),
('삭제: 제출 전 blur 검증',F,DV,mode(DV,'blur'),WEB),
('변경: 제출 전 change 검증',F,CV,mode(CV,'change'),WEB),
('변경: 제출 전 blur 검증',F,CV,mode(CV,'blur'),WEB),
('변경: 기본 제출 막지 않기',F,PD,PD.replace("          event.preventDefault();\n",""),WEB),
('삭제: 기본 제출 막지 않기',F,PD2,PD2.replace("              event.preventDefault();\n",""),WEB),
('가입 안내에 상한 넣기',G,"passwordPlaceholder({ min: MIN_PASSWORD_LENGTH })","passwordPlaceholder({ min: MAX_PASSWORD_LENGTH })",WEB),
('하한 바꾸기(가입 안내)',U,"MIN_PASSWORD_LENGTH = 8","MIN_PASSWORD_LENGTH = 10",WEB),
('새 비밀번호 하한을 바이트로',U,NEW,NEW.replace("minLength","minBytes"),SH),
('새 비밀번호 상한을 바이트로',U,NEW,NEW.replace("maxLength","maxBytes"),SH),
('재확인 상한을 바이트로',U,EX,EX.replace("maxLength","maxBytes"),SH),
('새 비밀번호 합치기',U,NEW,NEW.replace("v.string(), ","v.string(), "+N),SH),
('재확인 합치기',U,EX,EX.replace("v.string(), ","v.string(), "+N),SH),
]
if __name__=='__main__':
    for name,f,a,b,cmd in ms:
        s=open(f).read()
        if a not in s or a==b: print('MISS',name,flush=True); continue
        open(f,'w').write(s.replace(a,b,1))
        r=subprocess.run(cmd,shell=True,capture_output=True,text=True); open(f,'w').write(s)
        o=re.sub(r'\x1b\[[0-9;]*m','',r.stdout+r.stderr)
        fails=list(dict.fromkeys(re.findall(r'(?:\(fail\)|×)\s+(.{0,70})',o)))
        print('CAUGHT' if r.returncode else 'SURVIVED',name,fails[:2],flush=True)
