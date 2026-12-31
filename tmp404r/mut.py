import subprocess
D='src/features/auth/'
A,L,C,X,S,N=[D+f+'.tsx' for f in('account-sheet-actions','logout-sheets','change-password-sheet','delete-account-sheet','settings-screen','settings-security-section')]
M=[('바꾸지 않음',A,'useT();','useT();',1),
('로그아웃만 alert 없음(부르는 쪽 분기)',A,'role="alert"','role={confirmType === "submit" ? "alert" : undefined}',1),
('로그아웃만 대기 중 닫힘',L,'if (logout.isPending) return;',"if (logout.isPending && action === 'logoutAll') return;",1),
('모든 기기만 대기 중 닫힘',L,'if (logout.isPending) return;',"if (logout.isPending && action === 'logout') return;",1),
('로그아웃만 오류 남음',L,'logout.reset();',"if (action === 'logoutAll') logout.reset();",1),
('모든 기기만 오류 남음',L,'logout.reset();',"if (action === 'logout') logout.reset();",1),
('취소해도 안 닫힘',L,'    logout.reset();\n    setOpen(false);','    logout.reset();',1),
('로그아웃 시트의 대기 안 이어짐',L,'isPending={logout.isPending}','isPending={false}',1),
('로그아웃 시트의 오류 안 이어짐',L,'logout.isError ? errorMessageOf(logout.error) : null','null',1),
('모든 기기 문구가 로그아웃 것',L,'copy={t.settings.security.logoutAll}','copy={t.settings.logout}',1),
('비밀번호 변경이 안 비워짐',C,'    form.reset();\n','',1),
('비밀번호 변경 오류 남음',C,'    changePassword.reset();\n','',1),
('비밀번호 변경 대기 중 닫힘',C,'if (!isSubmitting) resetAndClose();','resetAndClose();',1),
('완료 알림 없음',C,'            onDone(t.settings.security.changePassword.done);\n','',1),
('삭제가 안 비워짐',X,'    form.reset();\n','',1),('삭제 오류 남음',X,'    deleteAccount.reset();\n','',1),
('삭제 대기 중 닫힘',X,'if (!isSubmitting) resetAndClose();','resetAndClose();',1),
('삭제 확인의 취소 안 이어짐',X,'                isPending={isSubmitting}\n                onCancel={close}','                isPending={isSubmitting}\n                onCancel={() => {}}',1),
('경고의 취소 안 이어짐',X,"              onCancel={close}\n            />\n          </Stack>\n        </>","              onCancel={() => {}}\n            />\n          </Stack>\n        </>",1),
('경고가 늘 대기',X,'isPending={false}','isPending={true}',1),
('섹션 단추가 바뀜',N,"onClick={() => setChangeOpen(true)}","onClick={() => setLogoutAllOpen(true)}",1),
('화면에 로그아웃 시트 없음',S,'      <LogoutConfirmationSheet />\n','',1),
('submit인데 onConfirm',C,'confirmType="submit"','confirmType="submit"\n            onConfirm={() => {}}',1),
]
sh=lambda c:subprocess.run(c,shell=True,capture_output=True,text=True,errors='replace')
for name,f,a,b,_ in M:
    src=open(f).read()
    if a not in src: print('## 못 찾음',name); continue
    open(f,'w').write(src.replace(a,b,1))
    v=sh('NO_COLOR=1 timeout -k 5 300 vitest run src/features/auth'); c=sh('tsc --noEmit')
    open(f,'w').write(src)
    bad=sorted({l.strip()[-80:] for l in (v.stdout+v.stderr).splitlines() if ' FAIL ' in l})
    print(f"## {'살아남음' if v.returncode==0 and c.returncode==0 else '잡음'} | {name} | 테스트 {len(bad)} exit{v.returncode} tsc {'오류' if c.returncode else '통과'} | {' // '.join(bad[:3])}",flush=True)
