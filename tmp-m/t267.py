import subprocess,re,sys
A='apps/bff/src/modules/auth/'
BFF="cd apps/bff && bun test src/modules/auth src/app.test.ts"
WEB="cd apps/web && bunx vitest run src/app/trpc.test.ts"
R=A+'adapters/redis.ts';S=A+'adapters/sql.ts';M=A+'adapters/memory.ts';N=A+'renew-session.ts';K='apps/web/src/app/refresh-key.ts';T='apps/web/src/app/trpc.ts'
ms=[
('redis: 새 토큰이 쓰였어도 반복',R,"if nextRaw and not cjson.decode(nextRaw).superseded then","if nextRaw then",BFF),
('sql: 새 토큰이 쓰였어도 반복',S,"successor && !successor.superseded &&","successor &&",BFF),
('memory: 새 토큰이 쓰였어도 반복',M,"successor && successor.supersededAt === null &&","successor &&",BFF),
('redis: 키를 비교하지 않기',R,"successor and successor.refreshKeyHash == ARGV[9] and","successor and",BFF),
('memory: 키를 비교하지 않기',M,"successor && successor.refreshKey === refreshKey ?","successor ?",BFF),
('redis: 세션 키를 보지 않기',R," and redis.call('EXISTS', sessKey) == 1 then\n    local nextKey"," then\n    local nextKey",BFF),
('redis: successor를 적지 않기',R,"if ARGV[9] ~= '' then st.successor","if false then st.successor",BFF),
('sql: seed를 적지 않기',S,"successor_seed: next.seed }","successor_seed: null }",BFF),
('redis: 찾기는 옛 규칙',R,"return !stored.superseded || isRetry ?","return !stored.superseded ?",BFF),
('sql: 찾기는 옛 규칙',S,"return (await this.findSuccessor(this.db, { token, refreshKey, seed: row.successor_seed })) ? row.user_id : null;","return null;",BFF),
('memory: 찾기는 옛 규칙',M,"stored.supersededAt === null || this.successorOf(stored, refreshKey) ?","stored.supersededAt === null ?",BFF),
('redis: 찾기가 바뀐 토큰도 모두 준다',R,"return !stored.superseded || isRetry ?","return true ?",BFF),
('파생에 갱신 키를 넣지 않기',A+'refresh-token.ts',"update(`${token}:${refreshKey}`)","update(token)",BFF),
('파생에 seed를 쓰지 않기',A+'refresh-token.ts',"CryptoHasher('sha256', seed)","CryptoHasher('sha256', 'fixed')",BFF),
('라우터가 키를 넘기지 않기',A+'router.ts',"            refreshKey: input.refreshKey,\n","",BFF),
('renew: 찾기에만 키',N,"rotate(presented, { refreshKey, onReuseDetected })","rotate(presented, { onReuseDetected })",BFF),
('renew: 회전에만 키',N,"findRenewableUserId(presented, refreshKey)","findRenewableUserId(presented)",BFF),
('renew: 폐기를 기다리지 않기',N,"await refreshTokens.revoke(","void refreshTokens.revoke(",BFF),
('로그인: 폐기를 기다리지 않기',A+'issue-verified-session.ts',"await refreshTokens.revoke(","void refreshTokens.revoke(",BFF),
('web: 매번 새 키',K,"storedKey() ?? lastKey ?? newKey()","newKey()",WEB),
('web: 메모리에만',K,"storedKey() ?? lastKey","lastKey",WEB),
('web: 저장소에만',K,"storedKey() ?? lastKey ??","storedKey() ??",WEB),
('web: 형식을 보지 않기',K,"v.is(refreshKeySchema, stored) ? stored : null","stored",WEB),
('web: 성공해도 버리지 않기',T,"    discardRefreshKey();\n","",WEB),
('web: 실패해도 버리기',T,"    } catch (error) {\n      throw new RefreshUnavailableError({ cause: error });","    } catch (error) {\n      discardRefreshKey();\n      throw new RefreshUnavailableError({ cause: error });",WEB),
('web: 429에도 버리기',T,"    if (res.status === 429) throw","    discardRefreshKey();\n    if (res.status === 429) throw",WEB),
('web: 5xx에도 버리기',T,"    if (res.status >= 500) throw","    discardRefreshKey();\n    if (res.status >= 500) throw",WEB),
('web: 성공만 버리기',T,"    discardRefreshKey();\n    if (res.ok) {\n","    if (res.ok) {\n      discardRefreshKey();\n",WEB),
('web: lastKey를 지우지 않기',K,"  lastKey = null;\n","",WEB),
]
i,m=int(sys.argv[1]),int(sys.argv[2])
for n,f,a,b,cmd in [('기준 bff','package.json','','',BFF),('기준 web','package.json','','',WEB)]+ms[i::m]:
    s=open(f).read()
    if a:
        if s.count(a)<1: print('MISS',n,flush=True); continue
        open(f,'w').write(s.replace(a,b,1))
    r=subprocess.run(cmd,shell=True,capture_output=True,text=True); open(f,'w').write(s)
    o=re.sub(r'\x1b\[[0-9;]*m','',r.stdout+r.stderr)
    fails=list(dict.fromkeys(re.findall(r'(?:FAIL|\(fail\)|×)\s+(.{0,150})',o)))
    print(f"[{n}] exit {r.returncode} {re.findall(r'(Tests .*|[0-9]+ (?:pass|fail|skip)$)',o,re.M)} {len(fails)} {fails[:3]}",flush=True)
    if not a and r.returncode: print(o[-6000:],flush=True)
