A='apps/web/src/app/'
B,R,S,T=A+'bff-fetch.ts',A+'refresh-session.ts',A+'ssr-headers.ts',A+'trpc.ts'
LAST="  return sendBff(input, init);\n}\n\nexport type"
def last(x): return x+"\n}\n\nexport type"
NR="new Set(['refresh', 'login', 'signup'])"
FIN=".finally(() => {\n      inflightRefresh = null;\n    })"
MUTANTS=[
('성공한 갱신만 비움',R,FIN,".then((done) => {\n      inflightRefresh = null;\n      return done;\n    })"),
('시작 시각을 잠금을 얻은 뒤에 잼',R,"renewUntilSettled({ requestedAt, taken })","renewUntilSettled({ requestedAt: Date.now(), taken })"),
('403 뒤에는 다른 탭의 갱신을 안 봄',R,"return cookiesRenewedAt() >= requestedAt","return res.status === 401 && cookiesRenewedAt() >= requestedAt"),
('401 뒤에는 다른 탭의 갱신을 안 봄',R,"return cookiesRenewedAt() >= requestedAt","return res.status !== 401 && cookiesRenewedAt() >= requestedAt"),
('뜻밖의 오류를 그대로 던짐',R,"      return false;\n    })","      throw error;\n    })"),
('504 위의 장애는 상실로',R,"res.status >= 500","(res.status >= 500 && res.status <= 504)"),
('400은 상실이 아님',R,"if (res.status >= 500)","if (res.status >= 500 || res.status === 400)"),
('거절 뒤 미래의 시각은 안 봄',R,"return cookiesRenewedAt() >= requestedAt","return cookiesRenewedAt() === requestedAt"),
('보내기 전 같은 시각만 봄',R,"cookiesRenewedAt() < requestedAt","cookiesRenewedAt() !== requestedAt"),
('다시 보낸 것도 401이면 상실을 알림',T,LAST,last("  const again = await sendBff(input, init);\n  if (again.status === 401) onSessionLost({ checkingUser: false });\n  return again;")),
('다시 보낸 것도 401이면 또 갱신(끝없이)',T,LAST,last("  return fetchWithRefresh(input, init, onSessionLost);")),
('다시 보낸 것도 401이면 한 번 더',T,LAST,last("  const again = await sendBff(input, init);\n  if (again.status !== 401) return again;\n  await refreshSession();\n  return sendBff(input, init);")),
('다시 보낼 때 방법과 본문이 빠짐',T,LAST,last("  return sendBff(input, { signal: init?.signal, headers: init?.headers });")),
('다시 보낼 때 본문만 빠짐',T,LAST,last("  return sendBff(input, { ...init, body: init?.body ? '{}' : undefined });")),
('다시 보낼 때 형식이 빠짐',T,LAST,last("  return sendBff(input, { ...init, headers: undefined });")),
('업무 쓰기의 401에는 갱신 안 함',T,"res.status !== 401 ||","res.status !== 401 || (init?.method === 'POST' && !procedure) ||"),
('로그아웃의 401에는 갱신 안 함',T,NR,"new Set(['refresh', 'login', 'signup', 'logout'])"),
('모두 로그아웃의 401에는 갱신 안 함',T,NR,"new Set(['refresh', 'login', 'signup', 'logoutAll'])"),
('계정 삭제의 401에는 갱신 안 함',T,NR,"new Set(['refresh', 'login', 'signup', 'deleteAccount'])"),
('가입의 401에 갱신',T,NR,"new Set(['refresh', 'login'])"),
('로그인의 401에 갱신',T,NR,"new Set(['refresh', 'signup'])"),
('갱신의 401에 갱신',T,NR,"new Set(['login', 'signup'])"),
('돌려주는 401에서 헤더가 빠짐',T,"new Response(await res.text(), res)","new Response(await res.text(), { status: 401 })"),
('취소를 오류 대신 401로',T,"if (init?.signal?.aborted) throw new DOMException('요청이 취소되었습니다.', 'AbortError');","if (init?.signal?.aborted) return unauthorized;"),
('상실을 알린 뒤 다시 보냄',T,"    return unauthorized;\n  }","  }"),
('x-real-ip도 넘김',S,"['cookie', ","['x-real-ip', 'cookie', "),
('origin도 넘김',S,"['cookie', ","['origin', 'cookie', "),
('host도 넘김',S,"['cookie', ","['host', 'cookie', "),
('IP 경로를 다른 이름으로',S,"if (value) headers[name] = value;","if (value) headers[name === 'x-forwarded-for' ? 'x-real-ip' : name] = value;"),
('헤더를 만들 때 한 번만 읽음',T,"  const clientAt = ","  const once = resolveSsrCookieHeaders();\n  const clientAt = ",("headers: () => resolveSsrCookieHeaders()","headers: () => once")),
('요청 사이에 헤더를 나눠 씀',S,"    const headers: Record<string, string> = {};","    const headers = shared;",("export const resolveSsrCookieHeaders","const shared: Record<string, string> = {};\nexport const resolveSsrCookieHeaders")),
('브라우저도 요청 id를 붙임',S,"({}))\n  .server","({ 'x-request-id': 'b-1' }))\n  .server"),
('보낸 쪽의 설정이 상한과 쿠키를 덮음',B,"{ ...init, credentials: 'include', signal }","{ credentials: 'include', signal, ...init }"),
('앞이 auth인 이름을 받음',B,"router === 'auth'","router?.startsWith('auth')"),
('경로의 첫 조각을 봄',B,"path.lastIndexOf('/')","path.indexOf('/', 8)"),
]
W="init?.method === 'POST'"
MUTANTS=[m for m in MUTANTS if m[0].startswith(('다시 보','계정 삭제','업무 쓰기'))]+[
('쓰기의 401에는 갱신 안 함',T,"res.status !== 401 ||","res.status !== 401 || "+W+" ||"),
('다시 보낼 때 계정이 빠짐',T,LAST,last("  return sendBff(String(input).split('?')[0] ?? '', init);")),
('업무 쓰기만 본문이 빠짐',T,LAST,last("  return sendBff(input, "+W+" && !procedure ? { ...init, body: '{}' } : init);")),
('계정 삭제만 본문이 빠짐',T,LAST,last("  return sendBff(input, procedure === 'deleteAccount' ? { ...init, body: '{}' } : init);")),
('계정 삭제만 형식이 빠짐',T,LAST,last("  return sendBff(input, procedure === 'deleteAccount' ? { ...init, headers: undefined } : init);")),
('사용자 확인만 되풀이',T,LAST,last("  return procedure === 'getCurrentUser' ? fetchWithRefresh(input, init, onSessionLost) : sendBff(input, init);")),
('업무 읽기만 되풀이',T,LAST,last("  return procedure ? sendBff(input, init) : fetchWithRefresh(input, init, onSessionLost);")),
]
