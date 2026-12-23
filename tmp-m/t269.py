import subprocess,re,sys
F='apps/web/src/features/auth/settings-security.tsx';U='packages/shared/src/auth.ts';C='packages/shared/src/account.ts'
WEB="cd apps/web && bunx vitest run src/features/auth/settings-security.test.tsx"
SH="cd packages/shared && bun test src"
CHANGE='export function LogoutAllConfirmationSheet'
ms=[
('변경: blur에도 검증(모드 change)',F,"validationLogic: revalidateLogic(),\n    validators: { onDynamic: changeP","validationLogic: revalidateLogic({ mode: 'change' }),\n    validators: { onDynamic: changeP",WEB),
('변경: 제출할 때만 검증',F,"validationLogic: revalidateLogic(),\n    validators: { onDynamic: changeP","validationLogic: revalidateLogic({ modeAfterSubmission: 'submit' }),\n    validators: { onDynamic: changeP",WEB),
('변경: 검증 없음',F,"    validators: { onDynamic: changePasswordRequestSchema },\n","",WEB),
('변경: 닫을 때 폼을 비우지 않기',F,"    changePassword.reset();\n    form.reset();","    changePassword.reset();",WEB),
('변경: 닫을 때 요청 오류를 지우지 않기',F,"    changePassword.reset();\n    form.reset();","    form.reset();",WEB),
('변경: 보내는 중에도 닫기',F,"if (!changePassword.isPending) resetAndClose();","resetAndClose();",WEB),
('변경: 취소 버튼을 막지 않기',F,"disabled={changePassword.isPending} onClick","onClick",WEB),
('변경: 다듬어 보내기',F,"changePassword.mutate(value, {","changePassword.mutate({ currentPassword: value.currentPassword.trim(), newPassword: value.newPassword.trim() }, {",WEB),
('변경: 문구 바꿔 넣기',F,"min_length: t.settings.security.changePassword.newTooShort({ min: MIN_PASSWORD_LENGTH })","min_length: t.auth.signup.passwordTooShort({ min: MIN_PASSWORD_LENGTH })",WEB),
('변경: 긴 비밀번호 문구 빼기',F,"      max_length: t.settings.security.changePassword.newTooLong({ max: MAX_PASSWORD_LENGTH }),\n","",WEB),
('변경: 성공해도 닫지 않기',F,"          resetAndClose();\n          onDone","          onDone",WEB),
('삭제: 검증 없음',F,"    validators: { onDynamic: deleteAccountRequestSchema },\n","",WEB),
('삭제: 제출할 때만 검증',F,"validationLogic: revalidateLogic(),\n    validators: { onDynamic: deleteA","validationLogic: revalidateLogic({ modeAfterSubmission: 'submit' }),\n    validators: { onDynamic: deleteA",WEB),
('삭제: 폼을 비우지 않기',F,"    deleteAccount.reset();\n    form.reset();","    deleteAccount.reset();",WEB),
('삭제: 요청 오류를 지우지 않기',F,"    deleteAccount.reset();\n    form.reset();","    form.reset();",WEB),
('삭제: 보내는 중에도 닫기',F,"if (!deleteAccount.isPending) resetAndClose();","resetAndClose();",WEB),
('삭제: 취소 버튼을 막지 않기',F,"disabled={deleteAccount.isPending} onClick","onClick",WEB),
('삭제: 다듬어 보내기',F,"deleteAccount.mutate(value, {","deleteAccount.mutate({ password: value.password.trim() }, {",WEB),
('공용: 새 비밀번호 다듬기',U,"newPasswordSchema = v.pipe(v.string(),","newPasswordSchema = v.pipe(v.string(), v.trim(),",SH),
('공용: 새 비밀번호 하한 없음',U,"newPasswordSchema = v.pipe(v.string(), v.minLength(MIN_PASSWORD_LENGTH),","newPasswordSchema = v.pipe(v.string(),",SH),
('공용: 재확인에 새 규칙',C,"password: existingPasswordSchema,\n});","password: newPasswordSchema,\n});",SH),
('공용: 새 비밀번호에 옛 상한',C,"newPassword: newPasswordSchema","newPassword: existingPasswordSchema",SH),
('공용: 로그인에 새 규칙',U,"  password: existingPasswordSchema","  password: newPasswordSchema",SH),
]
i,n=int(sys.argv[1]),int(sys.argv[2])
for k,(name,f,a,b,cmd) in enumerate(ms):
    if k%n!=i: continue
    s=open(f).read()
    if a not in s: print('MISS',name,flush=True); continue
    open(f,'w').write(s.replace(a,b,1))
    r=subprocess.run(cmd,shell=True,capture_output=True,text=True); open(f,'w').write(s)
    o=re.sub(r'\x1b\[[0-9;]*m','',r.stdout+r.stderr)
    fails=list(dict.fromkeys(re.findall(r'(?:FAIL|\(fail\)|×)\s+(.{0,150})',o)))
    print(f"[{name}] exit {r.returncode} {len(fails)} {fails[:2]}",flush=True)
