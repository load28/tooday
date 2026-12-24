A='apps/web/src/app/'
B,R,S,T=A+'bff-fetch.ts',A+'refresh-session.ts',A+'ssr-headers.ts',A+'trpc.ts'
L="  if (init?.signal?.aborted) throw new DOMException('요청이 취소되었습니다.', 'AbortError');\n"
V="if (value) headers[name] = value;"
MUTANTS=[
('장애를 502부터',R,"res.status >= 500","res.status >= 502"),
('장애를 500과 503만',R,"res.status >= 500","(res.status === 500 || res.status === 503)"),
('장애를 503까지만',R,"res.status >= 500","(res.status >= 500 && res.status <= 503)"),
('거절 뒤: 한 번이라도 갱신했으면 성공',R,"return cookiesRenewedAt() >= requestedAt","return cookiesRenewedAt() > 0"),
('거절 뒤: 1ms 앞서도 성공',R,"return cookiesRenewedAt() >= requestedAt","return cookiesRenewedAt() >= requestedAt - 1"),
('보내기 전: 1ms 앞서도 안 보냄',R,"cookiesRenewedAt() < requestedAt","cookiesRenewedAt() < requestedAt - 1"),
('형식을 text/plain',R,"'Content-Type': 'application/json'","'Content-Type': 'text/plain'"),
('형식의 이름을 틀림',R,"'Content-Type': 'application/json'","'Content-Kind': 'application/json'"),
('잠금이 없을 때만 묶지 않음',R,"  inflightRefresh ??=","  if (!navigator.locks) inflightRefresh = null;\n  inflightRefresh ??="),
('사용자 확인이면 성공해도 상실',T,"  if (!refreshed) {","  if (refreshed && procedure === 'getCurrentUser') onSessionLost({ checkingUser: true });\n  if (!refreshed) {"),
('성공하면 처음 401을 돌려줌',T,"  return sendBff(input, init);\n}\n\nexport type","  return unauthorized;\n}\n\nexport type"),
('SSR에서 사용자 확인만 갱신',T,"typeof window === 'undefined'","(typeof window === 'undefined' && procedure !== 'getCurrentUser')"),
('SSR에서 업무만 갱신',T,"typeof window === 'undefined'","(typeof window === 'undefined' && procedure === 'getCurrentUser')"),
('갱신이 성공했을 때만 취소를 봄',T,"if (init?.signal?.aborted)","if (refreshed && init?.signal?.aborted)"),
('갱신이 거절됐을 때만 취소를 봄',T,"if (init?.signal?.aborted)","if (!refreshed && init?.signal?.aborted)"),
('상실을 알린 뒤에 취소를 봄',T,L+"  if (!refreshed) {","  if (!refreshed && init?.signal?.aborted) onSessionLost({ checkingUser: false });\n"+L+"  if (!refreshed) {"),
('모든 4xx에 갱신',T,"res.status !== 401 ||","res.status < 400 || res.status >= 500 ||"),
('헤더를 사용자 확인에만',T,"headers: () => resolveSsrCookieHeaders()","headers: () => (url.includes('?') ? {} : resolveSsrCookieHeaders())"),
('헤더를 업무에만',T,"headers: () => resolveSsrCookieHeaders()","headers: () => (url.includes('?') ? resolveSsrCookieHeaders() : {})"),
('IP 경로의 첫째만',S,V,"if (value) headers[name] = name === 'x-forwarded-for' ? (value.split(',')[0] ?? '') : value;"),
('IP 경로의 끝만',S,V,"if (value) headers[name] = name === 'x-forwarded-for' ? (value.split(',').at(-1) ?? '').trim() : value;"),
('user-agent도 넘김',S,"['cookie', ","['user-agent', 'cookie', "),
('쿠키가 없으면 아무것도 안 넘김',S,"    return headers;","    return headers.cookie ? headers : {};"),
('쿠키가 있으면 빈 값을 채움',S,V,"if (value || headers.cookie) headers[name] = value ?? '';"),
('Request를 못 읽음',B,"input instanceof URL ? input.href : input.url","String(input)"),
('계정 값의 빗금에 속음',B,"const [path = ''] = url.split('?', 1);","const path = url.replace('?', '');"),
('사용자 확인의 403에만 갱신',T,"res.status !== 401 ||","(res.status !== 401 && !(res.status === 403 && procedure === 'getCurrentUser')) ||"),
('비슷한 이름의 라우터를 받음',B,"router === 'auth'","router?.endsWith('auth')"),
]
