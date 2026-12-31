import subprocess
D='src/features/auth/'
A,L,C,X,S,N=[D+f+'.tsx' for f in('account-sheet-actions','logout-sheets','change-password-sheet','delete-account-sheet','settings-screen','settings-security-section')]
import sys
mode=sys.argv[1]
SEC,T=D+'settings-security.tsx',D+'settings-screen.test.tsx'
NEW=[('바꾸지 않음',A,'useT();','useT();'),
('로그아웃 시트의 대기 안 이어짐',L,'isPending={logout.isPending}','isPending={false}'),
('로그아웃만 대기 안 이어짐',L,'isPending={logout.isPending}',"isPending={action === 'logoutAll' && logout.isPending}"),
('모든 기기만 대기 안 이어짐',L,'isPending={logout.isPending}',"isPending={action === 'logout' && logout.isPending}"),
('경고의 취소가 빈 함수',X,"              onCancel={close}\n            />\n          </Stack>\n        </>","              onCancel={() => {}}\n            />\n          </Stack>\n        </>"),
('경고의 취소 빠짐',X,"              onCancel={close}\n            />\n          </Stack>\n        </>","            />\n          </Stack>\n        </>")]
OLD=[('바꾸지 않음',S,'useT();','useT();'),
('로그아웃 대기 안 이어짐',S,'loading={logout.isPending} ',''),('로그아웃 취소 대기 안 이어짐',S,'disabled={logout.isPending} ',''),
('모든 기기 대기 안 이어짐',SEC,'loading={logoutAll.isPending} ',''),
('경고의 취소 빠짐',SEC,"fullWidth onClick={close}>\n              {t.settings","fullWidth>\n              {t.settings")]
if mode=='line':
    t=open(T).read(); k="  expect(screen.getByRole('dialog').dataset.state).toBe('open');\n"; assert t.count(k)==1
    open(T,'w').write(t.replace(k,k+"  expect(screen.getByRole<HTMLButtonElement>('button', { name: t.settings.cancel }).disabled).toBe(true);\n"))
M=OLD if mode=='old' else NEW
sh=lambda c:subprocess.run(c,shell=True,capture_output=True,text=True,errors='replace')
for name,f,a,b in M:
    src=open(f).read()
    if a not in src: print('## 못 찾음',name); continue
    open(f,'w').write(src.replace(a,b,1))
    v=sh('NO_COLOR=1 timeout -k 5 300 vitest run src/features/auth'); c=sh('tsc --noEmit')
    open(f,'w').write(src)
    bad=sorted({l.strip()[-80:] for l in (v.stdout+v.stderr).splitlines() if ' FAIL ' in l})
    print(f"## {'살아남음' if v.returncode==0 and c.returncode==0 else '잡음'} | {name} | 테스트 {len(bad)} exit{v.returncode} tsc {'오류' if c.returncode else '통과'} | {' // '.join(bad[:3])}",flush=True)
