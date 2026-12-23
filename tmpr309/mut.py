import os, signal, subprocess, sys
arm = sys.argv[1]; k, n = map(int, sys.argv[2].split('/'))
C='apps/web/src/app/session-cookies.ts';T='apps/web/src/app/trpc.ts';S='apps/web/src/entities/auth/server-cache.ts';R='apps/web/src/router.tsx';E='apps/web/src/app/task-events.ts'
at = 'cookiesRenewedAt()' if arm == 'new' else 'lastRefreshedAt()'
mark = 'markCookiesRenewed();' if arm == 'new' else 'markRefreshed();'
BOTH=[
('바꾸지 않음(살아남아야 함)',T,"super('refresh throttled')","super('refresh throttled!')"),
('차례가 왔을 때 시각을 안 봄',T,f'    if ({at} >= requestedAt) return true;\n',''),
('거절 뒤 시각을 안 봄',T,f'    return {at} >= requestedAt;','    return false;'),
('갱신 성공을 적지 않음',T,f'      {mark}\n      return true;','      return true;'),
('시각을 >로 견줌',T,f'if ({at} >= requestedAt)',f'if ({at} > requestedAt)'),
('401에 키를 안 버림',T,'if (res.ok || res.status === 401) discardRefreshKey();','if (res.ok) discardRefreshKey();'),
('앞선 로그인의 늦은 답을 받음',S,"    if (expected !== generation) throw new DOMException('인증 세션이 변경되었습니다.', 'AbortError');\n    await queryClient",'    await queryClient'),
('확인의 계정이 달라도 안 엶',S,'      if (userId && user && userId !== user.id) transport.accountChanged();\n',''),
('409에 안 엶',R,'  onAccountChanged(reopenPage);\n',''),
('SSE의 계정 바뀜에 안 엶',R,'onAccountChanged: reopenPage });','onAccountChanged: () => {} });'),
('세션 상실에 안 나감',R,'    leaveForLogin();\n  });','  });'),
('single-flight 없음',T,'inflightRefresh ??= ','inflightRefresh = '),
('SSE가 갱신하지 않음',E,'refreshSession()','Promise.resolve(true)'),
]
NEW=[
('누른 것만 다른 이름의 잠금',C,'request(COOKIE_LOCK_NAME, options','request(options.steal ? "other" : COOKIE_LOCK_NAME, options'),
('잠금 이름을 바꿈(옛 화면과 다름)',C,"'tooday:refresh';","'tooday:cookies';"),
('빼앗긴 갱신이 키를 버림',T,'    } catch (error) {\n      throw new RefreshUnavailableError({ cause: error });','    } catch (error) {\n      if (taken.aborted) discardRefreshKey();\n      throw new RefreshUnavailableError({ cause: error });'),
('다시 줄 설 때마다 시각을 새로 잼',T,'if (cookiesRenewedAt() >= requestedAt) return true;','if (cookiesRenewedAt() >= Date.now()) return true;'),
('누른 것을 보낼 때 이미 받았다고 적음',T,'    const res = await fetchBff(input, init, taken);',"    if (effect === 'renewed') markCookiesRenewed();\n    const res = await fetchBff(input, init, taken);"),
('끝남을 성공에만 적음',C,'''    try {
      return await work(taken.signal);
    } finally {
      finished = true;
    }''','''    const done = await work(taken.signal);
    finished = true;
    return done;'''),
('두 번 빼앗기면 그만둠',C,'  for (;;) {','  for (let turn = 0; turn < 2; turn += 1) {'),
('잠금을 못 얻으면 갱신만 보내고 누른 것은 실패',C,'if (!started) return run();','if (!started && options.steal) throw error;\n    if (!started) return run();'),
('잠금을 못 얻으면 누른 것만 보내고 갱신은 실패',C,'if (!started) return run();','if (!started && !options.steal) throw error;\n    if (!started) return run();'),
('빼앗긴 요청이 끊기지만 잠금 없이 다시 보냄',C,'    throw new CookiesTakenError();','    return work(new AbortController().signal);'),
('작업 전체를 잠금: 401 뒤의 갱신이 안에 있음',T,'  const res = await sendBff(input, init);\n','  const res = await sendBff(input, init);\n  if (res.status === 401 && COOKIE_EFFECT[procedure ?? "getCurrentUser"] !== "kept") return replaceCookies(async () => { await refreshSession(); return res; });\n'),
('로그인한 답의 401을 갱신함',T,"new Set(['refresh', 'login', 'signup'])","new Set(['refresh'])"),
('쓰기 성공이면 지운 것도 적음',T,"if (res.ok && effect === 'renewed')",'if (res.ok)'),
('빼앗김을 갱신 실패로 알림',C,'      if (!(error instanceof CookiesTakenError)) throw error;','      throw error;'),
('줄을 서되 잠겨 있으면 그냥 보냄',C,'holdCookies(work, {})','holdCookies(work, { ifAvailable: true })'),
]
for i, (name, file, old, new) in enumerate(BOTH + (NEW if arm == 'new' else [])):
    if i % n != k: continue
    src = open(file).read()
    if src.count(old) != 1:
        print(f'## [{arm}] 못 찾음({src.count(old)}): {name}', flush=True); continue
    open(file, 'w').write(src.replace(old, new))
    log = open('/tmp/mut.log', 'w+')
    p = subprocess.Popen('cd apps/web && NO_COLOR=1 bun run test --testTimeout 8000', shell=True, stdout=log, stderr=subprocess.STDOUT, start_new_session=True)
    try: code = p.wait(timeout=240)
    except subprocess.TimeoutExpired:
        os.killpg(p.pid, signal.SIGKILL); p.wait(); code = '멈춤'
    log.seek(0); text = log.read()
    bad = sorted({l.strip().replace('FAIL  ','')[:170] for l in text.splitlines() if ' FAIL ' in l})
    print(f"## [{arm}] {'살아남음' if code == 0 else '잡음'}({code}): {name} | {len(bad)} | {' // '.join(bad[:4])}", flush=True)
    if not bad and code != 0: print(text[-1500:], flush=True)
    open(file, 'w').write(src)
