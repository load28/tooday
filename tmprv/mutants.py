import os
A='apps/web/src/app/'; NEW=os.path.exists(A+'refresh-session.ts')
f=lambda n:A+(n if NEW else 'trpc.ts')
B,R,S,T=f('bff-fetch.ts'),f('refresh-session.ts'),f('ssr-headers.ts'),f('trpc.ts')
E=A+'task-events.ts'
MUTANTS=[
('부른 쪽 설정이 쿠키를 덮음',B,"{ ...init, credentials: 'include', signal }","{ credentials: 'include', signal, ...init }"),
('답을 받기 전에 새 쿠키로 적음',B,"    const res = await fetchBff(input, init, taken);\n    if (res.ok && effect === 'renewed') markCookiesRenewed();","    if (effect === 'renewed') markCookiesRenewed();\n    const res = await fetchBff(input, init, taken);"),
('로그아웃이 차례를 안 지킴',B,"if (effect === 'kept')","if (effect !== 'renewed')"),
('로그인이 차례를 안 지킴',B,"if (effect === 'kept')","if (effect !== 'removed')"),
('차례를 늘 지킴',B,"if (effect === 'kept') return fetchBff(input, init);\n",""),
('URL 객체를 못 읽음',B,"input instanceof URL ? input.href : input.url","(input as Request).url"),
('주소의 앞 슬래시에서 자름',B,"path.lastIndexOf('/')","path.indexOf('/')"),
('모르는 인증 이름도 받음',B,"isAuthProcedure(name) ? name : undefined","true ? (name as AuthProcedure) : undefined"),
('프로토타입 이름도 받음',B,"Object.hasOwn(COOKIE_EFFECT, name)","name in COOKIE_EFFECT"),
('계정을 해시하지 않음',B,"accountTag(userId)","userId"),
('500만 상실로',R,"res.status >= 500","res.status > 500"),
('4xx도 알 수 없음으로',R,"res.status >= 500","res.status >= 400"),
('403에도 키를 버림',R,"res.ok || res.status === 401","res.ok || res.status === 401 || res.status === 403"),
('같은 시각의 갱신을 옛것으로',R,"return cookiesRenewedAt() >= requestedAt;","return cookiesRenewedAt() > requestedAt;"),
('같은 시각이면 다시 보냄',R,"cookiesRenewedAt() < requestedAt","cookiesRenewedAt() <= requestedAt"),
('부른 시각을 안 봄',R,"const requestedAt = Date.now();","const requestedAt = 0;"),
('두 번째부터 5초를 잼',R,"if (superseded === 0) giveUpAt","if (superseded === 1) giveUpAt"),
('간격이 안 늘어남',R,"fullJitterDelayMs(superseded, SUPERSEDED_RETRY)","fullJitterDelayMs(0, SUPERSEDED_RETRY)"),
('간격을 한 번 건너뜀',R,"fullJitterDelayMs(superseded, SUPERSEDED_RETRY)","fullJitterDelayMs(superseded + 1, SUPERSEDED_RETRY)"),
('실패한 갱신을 안 비움',R,".finally(() => {\n      inflightRefresh = null;\n    })",".then((ok) => {\n      inflightRefresh = null;\n      return ok;\n    })"),
('429만 그대로 던짐',R,"error instanceof RefreshThrottledError || error instanceof RefreshUnavailableError","error instanceof RefreshThrottledError"),
('5xx만 그대로 던짐',R,"error instanceof RefreshThrottledError || error instanceof RefreshUnavailableError","error instanceof RefreshUnavailableError"),
('오류 이름을 안 밝힘',R,"    this.name = 'RefreshUnavailableError';\n",""),
('429의 오류 이름을 안 밝힘',R,"    this.name = 'RefreshThrottledError';\n",""),
('갱신을 쿠키 바꾸기의 차례로 보냄(R)',R,"renewCookies((taken)","renewCookiesNow((taken)"),
('가입의 401에도 갱신',T,"new Set(['refresh', 'login', 'signup'])","new Set(['refresh', 'login'])"),
('403에도 갱신',T,"res.status !== 401","(res.status !== 401 && res.status !== 403)"),
('다시 보낼 때 취소 신호를 버림',T,"  return sendBff(input, init);\n}\n\nexport type","  return sendBff(input, { ...init, signal: null });\n}\n\nexport type"),
('401의 본문만 돌려줌',T,"new Response(await res.text(), res)","new Response(await res.text(), { status: res.status })"),
('갱신에 실패해도 다시 보냄',T,"    return unauthorized;\n  }\n","  }\n"),
('갱신에 성공해도 알림',T,"if (!refreshed) {","if (refreshed) onSessionLost({ checkingUser: false });\n  if (!refreshed) {"),
('첫 듣는 이에게만 알림',T,"for (const listener of listeners) listener(...args);","for (const listener of [...listeners].slice(0, 1)) listener(...args);"),
('계정 바뀜과 상실을 뒤바꿈',T,"onSessionLost: sessionLost.add,","onSessionLost: accountChanged.add as never,"),
('인증 요청에도 계정을 붙임',T,"clientAt(bffUrl(TRPC_ENDPOINT)).auth","clientAt(accountUrl(TRPC_ENDPOINT, 'x')).auth"),
('SSE가 실패를 상실로',E,"if (ok) connect();\n          else onSessionLost();","onSessionLost();"),
]
if not NEW: MUTANTS=[m for m in MUTANTS]
# import를 건드려야 하는 변이는 뺀다
MUTANTS=[m for m in MUTANTS if 'renewCookiesNow' not in m[3]]
