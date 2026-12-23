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
BOTH=[]
NEW=[
('바꾸지 않음(살아남아야 함)',C,'cookies taken','cookies taken!'),
('누른 것만 다른 이름의 잠금',C,'request(COOKIE_LOCK_NAME, options','request(options.steal ? "other" : COOKIE_LOCK_NAME, options'),
('줄을 서되 잠겨 있으면 그냥 보냄',C,'holdCookies(work, {})','holdCookies(work, { ifAvailable: true })'),
('잠금 이름을 바꿈',C,"'tooday:refresh';","'tooday:cookies';"),
('빼앗긴 갱신이 키를 버림',T,'    } catch (error) {\n      throw new RefreshUnavailableError({ cause: error });','    } catch (error) {\n      if (taken.aborted) discardRefreshKey();\n      throw new RefreshUnavailableError({ cause: error });'),
('시각을 차례 때 잼',T,'if (cookiesRenewedAt() >= requestedAt) return true;','if (cookiesRenewedAt() >= Date.now()) return true;'),
('전의 코드: 끝났으면 잠금의 오류를 던짐',C,'  } catch {\n    if (!result) return run();\n    if (finished) return result;','  } catch (error) {\n    if (!result) return run();\n    if (finished) throw error;'),
('끝난 일도 끊고 답은 씀',C,'    if (finished) return result;\n    taken.abort();','    taken.abort();\n    if (finished) return result;'),
('끝난 일을 다시 함',C,'if (finished) return result;','if (finished) return run();'),
('끝남을 성공에만 적음',C,'result = work(taken.signal).finally(() => {\n      finished = true;\n    });','result = work(taken.signal).then((value) => {\n      finished = true;\n      return value;\n    });'),
('돌고 있어도 답을 기다림',C,'if (finished) return result;','return result;'),
('안 끊음',C,'    taken.abort();\n',''),
('갱신만 끝난 답을 씀',C,'if (finished) return result;','if (finished && options.steal) throw new CookiesTakenError();\n    if (finished) return result;'),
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
