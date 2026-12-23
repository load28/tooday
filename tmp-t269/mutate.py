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
('변경: 보내는 중에도 닫기',F,"if (!isSubmitting) resetAndClose();","resetAndClose();",WEB),
('변경: 취소 버튼을 막지 않기',F,"disabled={isSubmitting} onClick","onClick",WEB),
('변경: 다듬어 보내기',F,".mutateAsync(value, {\n          onSuccess: () => {\n            resetAndClose();\n            onDone",".mutateAsync({ currentPassword: value.currentPassword.trim(), newPassword: value.newPassword.trim() }, {\n          onSuccess: () => {\n            resetAndClose();\n            onDone",WEB),
('변경: 문구 바꿔 넣기',F,"min_length: t.settings.security.changePassword.newTooShort({ min: MIN_PASSWORD_LENGTH })","min_length: t.auth.signup.passwordTooShort({ min: MIN_PASSWORD_LENGTH })",WEB),
('변경: 긴 비밀번호 문구 빼기',F,"      max_length: t.settings.security.changePassword.newTooLong({ max: MAX_PASSWORD_LENGTH }),\n","",WEB),
('변경: 성공해도 닫지 않기',F,"            resetAndClose();\n            onDone","            onDone",WEB),
('삭제: 검증 없음',F,"    validators: { onDynamic: deleteAccountRequestSchema },\n","",WEB),
('삭제: 제출할 때만 검증',F,"validationLogic: revalidateLogic(),\n    validators: { onDynamic: deleteA","validationLogic: revalidateLogic({ modeAfterSubmission: 'submit' }),\n    validators: { onDynamic: deleteA",WEB),
('삭제: 폼을 비우지 않기',F,"    deleteAccount.reset();\n    form.reset();","    deleteAccount.reset();",WEB),
('삭제: 요청 오류를 지우지 않기',F,"    deleteAccount.reset();\n    form.reset();","    form.reset();",WEB),
('삭제: 보내는 중에도 닫기',F,"if (!isSubmitting) resetAndClose();\n  };\n  const copy","resetAndClose();\n  };\n  const copy",WEB),
('삭제: 취소 버튼을 막지 않기',F,'              <Button type="button" tone="ghost" size="xl" fullWidth disabled={isSubmitting}','              <Button type="button" tone="ghost" size="xl" fullWidth',WEB),
('삭제: 다듬어 보내기',F,".mutateAsync(value, {\n          onSuccess: () => {\n            resetAndClose();\n            return",".mutateAsync({ password: value.password.trim() }, {\n          onSuccess: () => {\n            resetAndClose();\n            return",WEB),
('공용: 새 비밀번호 다듬기',U,"newPasswordSchema = v.pipe(v.string(),","newPasswordSchema = v.pipe(v.string(), v.trim(),",SH),
('공용: 새 비밀번호 하한 없음',U,"newPasswordSchema = v.pipe(v.string(), v.minLength(MIN_PASSWORD_LENGTH),","newPasswordSchema = v.pipe(v.string(),",SH),
('공용: 재확인에 새 규칙',C,"password: existingPasswordSchema,\n});","password: newPasswordSchema,\n});",SH),
('공용: 새 비밀번호에 옛 상한',C,"newPassword: newPasswordSchema","newPassword: existingPasswordSchema",SH),
('공용: 로그인에 새 규칙',U,"  password: existingPasswordSchema","  password: newPasswordSchema",SH),
('변경: 재확인의 긴 문구 빼기',F,"      max_length: t.auth.password.tooLong({ max: MAX_LOGIN_PASSWORD_LENGTH }),\n    },\n    newPassword","    },\n    newPassword",WEB),
('삭제: 재확인의 긴 문구 빼기',F,"      min_length: t.settings.security.deleteAccount.passwordRequired,\n      max_length: t.auth.password.tooLong({ max: MAX_LOGIN_PASSWORD_LENGTH }),","      min_length: t.settings.security.deleteAccount.passwordRequired,",WEB),
('변경: 재확인 입력에 새 상한',F,'autoComplete="current-password"\n                maxLength={MAX_LOGIN_PASSWORD_LENGTH}','autoComplete="current-password"\n                maxLength={MAX_PASSWORD_LENGTH}',WEB),
('변경: 새 입력에 재확인 상한',F,"maxLength={MAX_PASSWORD_LENGTH}","maxLength={MAX_LOGIN_PASSWORD_LENGTH}",WEB),
('삭제: 입력에 새 상한',F,'name="password"\n                    autoComplete="current-password"\n                    maxLength={MAX_LOGIN_PASSWORD_LENGTH}','name="password"\n                    autoComplete="current-password"\n                    maxLength={MAX_PASSWORD_LENGTH}',WEB),
('변경: 새 입력의 자동 완성 이름',F,'autoComplete="new-password"','autoComplete="current-password"',WEB),
('변경: 두 문구 뒤바꾸기',F,"messages.currentPassword)","messages.newPassword)",WEB),
('변경: 검증을 재확인만',F,"validators: { onDynamic: changePasswordRequestSchema }","validators: { onDynamic: changePasswordRequestSchema.entries.currentPassword as never }",WEB),
('변경: 제출한 값 대신 빈 값',F,".mutateAsync(value, {\n          onSuccess: () => {\n            resetAndClose();\n            onDone",".mutateAsync({ ...value, currentPassword: '' }, {\n          onSuccess: () => {\n            resetAndClose();\n            onDone",WEB),
('변경: 서버 오류를 보이지 않기',F,"{changePassword.isError ? (","{false ? (",WEB),
('변경: 끝났다고 알리지 않기',F,"            onDone(t.settings.security.changePassword.done);\n","",WEB),
('삭제: 끝나도 닫지 않기',F,"            resetAndClose();\n            return navigateToLogin();","            return navigateToLogin();",WEB),
('삭제: 로그인으로 보내지 않기',F,"            return navigateToLogin();\n","",WEB),
('공용: 새 비밀번호 상한 없음',U,"v.minLength(MIN_PASSWORD_LENGTH), v.maxLength(MAX_PASSWORD_LENGTH)","v.minLength(MIN_PASSWORD_LENGTH)",SH),
('공용: 재확인 상한 없음',U,"v.minLength(1), v.maxLength(MAX_LOGIN_PASSWORD_LENGTH)","v.minLength(1)",SH),
('공용: 재확인 하한 없음',U,"v.pipe(v.string(), v.minLength(1), v.maxLength(MAX_LOGIN_PASSWORD_LENGTH))","v.pipe(v.string(), v.maxLength(MAX_LOGIN_PASSWORD_LENGTH))",SH),
('공용: 재확인 다듬기',U,"existingPasswordSchema = v.pipe(v.string(),","existingPasswordSchema = v.pipe(v.string(), v.trim(),",SH),
('공용: 재확인에 새 규칙(변경)',C,"currentPassword: existingPasswordSchema","currentPassword: newPasswordSchema",SH),
('공용: 가입에 재확인 규칙',U,"  password: newPasswordSchema","  password: existingPasswordSchema",SH),
('공용: 새 상한 값 바꾸기',U,"MAX_PASSWORD_LENGTH = 128","MAX_PASSWORD_LENGTH = 256",SH),
('공용: 재확인 상한 값 바꾸기',U,"MAX_LOGIN_PASSWORD_LENGTH = 1024","MAX_LOGIN_PASSWORD_LENGTH = 512",SH),
('공용: 하한 값 바꾸기',U,"MIN_PASSWORD_LENGTH = 8","MIN_PASSWORD_LENGTH = 7",SH),
('변경: 보내는 중에 화면 상태로만 닫기 막기',F,"if (!isSubmitting) resetAndClose();\n  };\n\n  return","if (!changePassword.isPending) resetAndClose();\n  };\n\n  return",WEB),
('삭제: 보내는 중에 화면 상태로만 닫기 막기',F,"if (!isSubmitting) resetAndClose();\n  };\n  const copy","if (!deleteAccount.isPending) resetAndClose();\n  };\n  const copy",WEB),
('변경: 응답을 기다리지 않기',F,"      changePassword\n        .mutateAsync(value, {","      void changePassword\n        .mutateAsync(value, {",WEB),
('삭제: 응답을 기다리지 않기',F,"      deleteAccount\n        .mutateAsync(value, {","      void deleteAccount\n        .mutateAsync(value, {",WEB),
('변경: 실패를 받지 않기',F,"            onDone(t.settings.security.changePassword.done);\n          },\n        })\n        .catch(() => undefined),","            onDone(t.settings.security.changePassword.done);\n          },\n        }),",WEB),
('삭제: 실패를 받지 않기',F,"            return navigateToLogin();\n          },\n        })\n        .catch(() => undefined),","            return navigateToLogin();\n          },\n        }),",WEB),
('변경: 보내는 중 표시를 요청 상태로',F,"loading={isSubmitting}>\n            {t.settings.security.changePassword.submit}","loading={changePassword.isPending}>\n            {t.settings.security.changePassword.submit}",WEB),
('삭제: 보내는 중 표시를 요청 상태로',F,"loading={isSubmitting}>\n                {copy.confirm}","loading={deleteAccount.isPending}>\n                {copy.confirm}",WEB),
]
i,n=int(sys.argv[1]),int(sys.argv[2])
for k,(name,f,a,b,cmd) in enumerate(ms):
    if k%n!=i: continue
    s=open(f).read()
    if a not in s: print('MISS',name,flush=True); continue
    open(f,'w').write(s.replace(a,b,1))
    r=subprocess.run(cmd,shell=True,capture_output=True,text=True)
    d=subprocess.run('cd apps/web && CMP_COUNT=60 bunx vitest run src/features/auth/tmp-compare.test.tsx',shell=True,capture_output=True,text=True) if cmd==WEB else None
    open(f,'w').write(s)
    m=re.search(r'different (\d+)',d.stdout+d.stderr) if d else None
    print('CAUGHT' if r.returncode else 'SURVIVED', '| compare', m.group(1) if m else ('error' if d else '-'), end=' | ')
    o=re.sub(r'\x1b\[[0-9;]*m','',r.stdout+r.stderr)
    fails=list(dict.fromkeys(re.findall(r'(?:FAIL|\(fail\)|×)\s+(.{0,150})',o)))
    print(f"[{name}] exit {r.returncode} {len(fails)} {fails[:2]}",flush=True)
