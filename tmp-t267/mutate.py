import subprocess,re
A='apps/bff/src/modules/auth/'
BFF="cd apps/bff && bun test src/modules/auth/adapters/adapters.test.ts src/modules/auth/adapters/redis.test.ts src/modules/auth/renew-session.test.ts src/modules/auth/refresh-token.test.ts src/app.test.ts src/auth-abuse.test.ts"
WEB="cd apps/web && bunx --no-install vitest run src/app/trpc.test.ts"
R=A+'adapters/redis.ts';S=A+'adapters/sql.ts';M=A+'adapters/memory.ts';N=A+'renew-session.ts';K='apps/web/src/app/refresh-key.ts';T='apps/web/src/app/trpc.ts'
ms=[
('redis: 재시도가 유예 시계를 되감는다',R,"then return { 'repeated', raw,","then st.supersededAt = now redis.call('SET', KEYS[1], cjson.encode(st), 'PX', math.max(1, redis.call('PTTL', KEYS[1]))) return { 'repeated', raw,",BFF),
('sql: 재시도가 유예 시계를 되감는다',S,"if (successor) return expired ? null : successor;","if (successor) { await tx.updateTable('refresh_tokens').set({ superseded_at: new Date(now) }).where('token_hash', '=', hash).execute(); return expired ? null : successor; }",BFF),
('redis: 다른 키의 거절이 재료를 지운다',R,"< grace then return { 'grace'","< grace then st.successor = nil redis.call('SET', KEYS[1], cjson.encode(st), 'PX', math.max(1, redis.call('PTTL', KEYS[1]))) return { 'grace'",BFF),
('sql: 회전의 첫 조회가 잠금 밖 연결',S,"const row = await this.findRow(tx, token);","const row = await this.findRow(this.db, token);",BFF),
('sql: 세션 잠금 없이 회전',S,"      await lockSession(tx, sessionId);\n      const now","      const now",BFF),
('sql: 옛 토큰의 만료를 새 토큰의 만료로 준다',S,"if (successor) return expired ? null : successor;","if (successor) return expired ? null : { ...successor, expiresAt: row.expires_at.getTime() };",BFF),
('sql: 재시도에 idle만 보고 absolute는 안 본다',S,"absoluteExpiresAt: row.absolute_expires_at.getTime() },\n        now,","absoluteExpiresAt: Number.POSITIVE_INFINITY },\n        now,",BFF),
('sql: 첫 갱신은 무작위, 재료만 적는다',S,"        token: next.token,","        token: next.seed ? next.seed : next.token,",BFF),
('redis: 재시도에 cutoff용 생성 시각을 지금으로',R,"sessionCreatedAt: stored.sessionCreatedAt ?? 0,\n    });","sessionCreatedAt: status === 'repeated' ? now : (stored.sessionCreatedAt ?? 0),\n    });",BFF),
('sql: 재시도에 생성 시각을 지금으로',S,"      sessionCreatedAt: row.session_created_at.getTime(),\n    };\n  }","      sessionCreatedAt: Date.now(),\n    };\n  }",BFF),
('renew: 재시도면 cutoff를 보지 않는다',N,"  if (!rotated) return null;\n","  if (!rotated) return null;\n  if (refreshKey !== undefined && userId === null) return rotated;\n",BFF),
('라우터: 재시도에 쿠키를 다시 주지 않는다(키가 있으면)',A+'router.ts',"            refreshKey: input.refreshKey,","            refreshKey: ctx.isNativeClient ? input.refreshKey : undefined,",BFF),
('라우터: 본문 토큰(네이티브)에는 키를 안 쓴다',A+'router.ts',"            refreshKey: input.refreshKey,","            refreshKey: input.refreshToken ? undefined : input.refreshKey,",BFF),
('web: 성공과 401에만 버린다(문서대로)',T,"    discardRefreshKey();\n    if (res.ok) {","    if (res.ok || res.status === 401) discardRefreshKey();\n    if (res.ok) {",WEB),
('web: 키를 탭 잠금 밖에서 만든다',T,"  inflightRefresh ??= withRefreshLock(async () => {","  const early = inflightRefresh ? '' : pendingRefreshKey();\n  inflightRefresh ??= withRefreshLock(async () => {",WEB,("refreshKey: pendingRefreshKey()","refreshKey: early")),
('web: 상한(TimeoutError)이면 버린다',T,"    } catch (error) {\n      throw new RefreshUnavailableError({ cause: error });","    } catch (error) {\n      if (error instanceof DOMException) discardRefreshKey();\n      throw new RefreshUnavailableError({ cause: error });",WEB),
('web: 저장소를 못 쓰면 키를 안 보낸다',K,"    keyWithoutStorage ??= newRefreshKey();","    keyWithoutStorage ??= '';",WEB),
('web: 고정 키',K,"  return Array.from(crypto.getRandomValues(new Uint8Array(32)),","  return Array.from(new Uint8Array(32),",WEB),
]
for m in [('BASE',None,'','',BFF),('BASE',None,'','',WEB)]+ms:
    n,f,a,b,cmd=m[:5]
    if f:
        s=open(f).read(); t=s
        for x,y in [(a,b)]+list(m[5:]):
            if t.count(x)!=1: print('MISS',n,t.count(x)); t=None; break
            t=t.replace(x,y)
        if t is None: continue
        open(f,'w').write(t)
    r=subprocess.run(['timeout','-k','5','200','bash','-c',cmd],capture_output=True,text=True)
    if f: open(f,'w').write(s)
    o=re.sub(r'\x1b\[[0-9;]*m','',r.stdout+r.stderr)
    fails=list(dict.fromkeys(re.findall(r'(?:FAIL|\(fail\)|×)\s+(.{0,140})',o)))
    print(('BASE' if not f else 'CAUGHT' if r.returncode else 'SURVIVED'),n,r.returncode,len(fails),fails[:2],flush=True)
    if not f and r.returncode: print(o[-4000:])
