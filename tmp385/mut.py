import subprocess,sys
D='src/features/auth/'
A,L,C,X=[D+f+'.tsx' for f in('account-sheet-actions','logout-sheets','change-password-sheet','delete-account-sheet')]
S,Y=D+'settings-screen.tsx',D+'settings-security.tsx'
NEW=[('바꾸지 않음',A,'useT();','useT();'),
('role 빠짐',A,' role="alert"',''),('오류를 안 보임',A,'errorMessage === null ?','true ?'),
('확인이 늘 button',A,'type={confirmType}','type="button"'),('확인이 늘 submit',A,'type={confirmType}','type="submit"'),
('확인의 onClick이 안 이어짐',A,' onClick={onConfirm}',''),
('대기 중 취소됨',A,' disabled={isPending}',''),('대기 중 또 확인됨',A,' loading={isPending}',''),('취소가 안 이어짐',A,' onClick={onCancel}',''),
('취소가 submit',A,'<Button tone="ghost"','<Button type="submit" tone="ghost"'),
('로그아웃→모든 기기',L,'action="logout"','action="logoutAll"'),('모든 기기→로그아웃',L,'action="logoutAll"','action="logout"'),
('로그아웃 오류 문구',L,'errorMessageOf={() => t.settings.logout.error}','errorMessageOf={(error) => accountErrorMessage(error, t)}'),
('모든 기기의 오류 문구',L,'errorMessageOf={(error) => accountErrorMessage(error, t)}','errorMessageOf={() => t.settings.logout.error}'),
('로그아웃 문구가 모든 기기의 것',L,'copy={t.settings.logout}','copy={t.settings.security.logoutAll}'),
('대기 중 시트 닫힘',L,'    if (logout.isPending) return;\n',''),('오류 남음',L,'    logout.reset();\n',''),
('성공해도 안 닫힘',L,'{ onSuccess: () => setOpen(false) }','{}'),
('열림을 같이 씀',L,'openAtom={logoutAllConfirmationOpenAtom}','openAtom={useSettingsStore().logoutConfirmationOpenAtom}'),
('비밀번호 오류 안 이어짐',C,'changePassword.isError ? accountErrorMessage(changePassword.error, t) : null','null'),
('비밀번호 대기 안 이어짐',C,'isPending={isSubmitting}','isPending={false}'),
('비밀번호 확인이 button(핸들러 없음)',C,'confirmType="submit"','confirmType="button"'),
('삭제 오류 안 이어짐',X,'deleteAccount.isError ? accountErrorMessage(deleteAccount.error, t) : null','null'),
('삭제 대기 안 이어짐',X,'isPending={isSubmitting}','isPending={false}'),
('경고의 onConfirm 빠짐',X,"              onConfirm={() => setStep('confirm')}\n",''),
('경고가 submit이면서 onConfirm',X,'confirmType="button"','confirmType="submit"'),
('confirmType 빠짐',X,'              confirmType="button"\n',''),
]
OLD=[('바꾸지 않음',S,'useT();','useT();'),
('로그아웃→모든 기기',S,"useAuthAction('logout')","useAuthAction('logoutAll')"),
('로그아웃 대기 중 닫힘',S,'    if (logout.isPending) return;\n',''),('로그아웃 오류 남음',S,'    logout.reset();\n',''),
('모든 기기→로그아웃',Y,"useAuthAction('logoutAll')","useAuthAction('logout')"),
('모든 기기 대기 중 닫힘',Y,'    if (logoutAll.isPending) return;\n',''),('모든 기기 오류 남음',Y,'    logoutAll.reset();\n','')]
which,k,n=sys.argv[1],int(sys.argv[2]),int(sys.argv[3])
sh=lambda c:subprocess.run(c,shell=True,capture_output=True,text=True,errors='replace')
for i,(name,f,a,b) in enumerate(NEW if which=='new' else OLD):
    if i%n!=k: continue
    src=open(f).read()
    if a not in src: print('## 못 찾음',name); continue
    open(f,'w').write(src.replace(a,b))
    v=sh('NO_COLOR=1 timeout -k 5 300 vitest run src/features/auth'); c=sh('tsc --noEmit')
    open(f,'w').write(src)
    bad=sorted({l.strip()[-90:] for l in v.stdout.splitlines()+v.stderr.splitlines() if ' FAIL ' in l})
    print(f"## {'살아남음' if v.returncode==0 and c.returncode==0 else '잡음'} | {name} | 테스트 실패 {len(bad)}(exit {v.returncode}) tsc {'오류' if c.returncode else '통과'} | {' // '.join(bad[:4])}",flush=True)
