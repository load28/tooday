import subprocess,re,sys
A='apps/bff/src/modules/auth/'
BFF="cd apps/bff && bun test src/app.test.ts"
WEB="cd apps/web && bunx vitest run src/app/trpc.test.ts"
SH="cd packages/shared && bun test src"
R=A+'adapters/redis.ts';S=A+'adapters/sql.ts';M=A+'adapters/memory.ts';N=A+'renew-session.ts';T0=A+'refresh-token.ts';K='apps/web/src/app/refresh-key.ts';T='apps/web/src/app/trpc.ts';P='packages/shared/src/auth.ts'
D="    if (res.ok || res.status === 401) discardRefreshKey();\n"
C="    } catch (error) {\n      throw new RefreshUnavailableError({ cause: error });"
ms=[
('R1 web: 30초 상한에 걸리면 버린다',T,C,"    } catch (error) {\n      if (error instanceof DOMException) discardRefreshKey();\n      throw new RefreshUnavailableError({ cause: error });",WEB),
('R1 bff: 본문 토큰이면 키를 무시한다',A+'router.ts',"refreshKey: input.refreshKey,","refreshKey: input.refreshToken ? undefined : input.refreshKey,",BFF),
('R2 web: 모든 4xx에서 버린다',T,D,"    discardRefreshKey();\n",WEB),
('R2 web: 400에서도 버린다',T,D,D.replace("=== 401","=== 401 || res.status === 400"),WEB),
('R2 web: 403에서도 버린다',T,D,D.replace("=== 401","=== 401 || res.status === 403"),WEB),
('R2 web: 성공에만 버린다',T,D,"    if (res.ok) discardRefreshKey();\n",WEB),
('R2 web: 401에만 버린다',T,D,"    if (res.status === 401) discardRefreshKey();\n",WEB),
('R2 web: 5xx에도 버린다',T,"    if (res.status >= 500) throw","    if (res.status >= 500) discardRefreshKey();\n    if (res.status >= 500) throw",WEB),
('R2 web: 429에도 버린다',T,"    if (res.status === 429) throw","    if (res.status === 429) discardRefreshKey();\n    if (res.status === 429) throw",WEB),
]
base=[('기준 bff','package.json','','',BFF),('기준 web','package.json','','',WEB),('기준 shared','package.json','','',SH)]
i,m,step=0,1,1
caught=missed=0
for n,f,a,b,cmd in base+ms[i*step::m*step]:
    s=open(f).read()
    if a:
        if s.count(a)!=1: print('MISS',n,s.count(a),flush=True); missed+=1; continue
        open(f,'w').write(s.replace(a,b))
    r=subprocess.run(['timeout','-k','5','150','bash','-c',cmd],capture_output=True,text=True); code=r.returncode; o=r.stdout+r.stderr
    open(f,'w').write(s)
    o=re.sub(r'\x1b\[[0-9;]*m','',o)
    fails=list(dict.fromkeys(re.findall(r'(?:FAIL|\(fail\)|×)\s+(.{0,150})',o)))
    if a:
        if code: caught+=1
        else: missed+=1
    print(f"{'BASE' if not a else 'CAUGHT' if code else 'SURVIVED'} [{n}] exit {code} {re.findall(r'(Tests .*|[0-9]+ (?:pass|fail|skip)$)',o,re.M)} {len(fails)} {fails[:2]}",flush=True)
    if not a and code: print(o[-7000:],flush=True)
print(f'caught {caught} missed {missed}')
