# T430 — WebView가 표를 웹 세션으로 바꾸는 `GET /auth/web-session`을 더한다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2027-01-02
- 완료: 2027-01-02

## 배경

T429가 앱 세션에 한 번 쓰는 표를 내지만 표를 쓰는 곳이 없다. 설계(`docs/native-bridge-design.md` 5절)는 앱의 숨은 WebView가
표를 `X-Web-Ticket` 헤더에 싣고 `GET /auth/web-session`을 열게 한다. Android의 `loadUrl(url, headers)`는 GET에만 헤더를 붙인다.

- `CLAUDE.md` 보안 절은 부작용을 tRPC mutation으로만 두게 한다. 이 주소가 그 규칙의 첫 예외다.
- 세션을 만드는 길은 `issueChild`(T416)이고, 웹 세션은 앱 세션의 `sessionCreatedAt`을 물려받는다(`apps/bff/src/modules/auth/refresh-token.ts`).
- 표를 낸 뒤 비밀번호가 바뀌면 `sessions_valid_after`가 앞으로 간다. `renewSession`(`renew-session.ts`)처럼 만든 뒤에 확인해야 한다.
- tRPC 밖의 주소는 컨텍스트의 `rateLimit`을 쓸 수 없다(`apps/bff/src/trpc/context.ts`).

## 작업 내용

- `modules/auth/web-session.ts`: 처리기. 차례는 IP 한도 → 형식(64자 hex) → `redeem` → `issueChild` → cutoff 확인(이르면 `revoke`) → 쿠키 둘.
  - 모든 답에 `Cache-Control: no-store`, 본문 없음. 실패는 401이고 쿠키를 건드리지 않는다. 리다이렉트하지 않는다.
  - 요청의 쿠키와 `Origin`은 보지 않는다. 저장소 예외는 앱의 오류 처리로 500이 된다.
  - 보안 이벤트 `auth_web_session_created`, `auth_web_session_rejected`(까닭 넷). 표 값은 남기지 않는다.
- `app.ts`: `BFF_WEB_TICKETS_ENABLED`가 켜져 있을 때만 주소를 단다(꺼지면 404).
- 한도 규칙 `webSessionIp`(IP당 30회/1분, Redis 장애 때 메모리). 정상 앱은 로그인과 `session.renew` 때 한 번씩만 연다. 같은 IP 뒤의 여러 사용자(이동통신 NAT)를 막지 않을 만큼 넉넉히 두고, `refreshIp`(60회/1분)보다 낮게 둔다. 표는 256비트라 한도는 맞히기가 아니라 저장소 부하를 막는다.
- `platform/rate-limit/consume.ts`: 한도 소모를 tRPC 컨텍스트와 이 주소가 함께 쓰게 뺐다.
- 문서: `CLAUDE.md` 예외 한 줄, 인증 문서 표, 설계 문서, 배포 문서와 `.env.example`.

| 기각한 대안 | 까닭 |
| --- | --- |
| cutoff를 `issueChild` 앞에서 한 번만 보기 | 표에는 사용자가 없어 앞에서 볼 수 없고, 사이에 바뀐 것을 놓친다 |
| 실패 때 쿠키 지우기 | 앞 웹 세션이 살아 있으면 괜히 끊는다. 설계는 401이 쿠키를 건드리지 않게 한다 |
| 스위치를 따로 두기 | 표를 내는 곳과 쓰는 곳은 함께 켜야 뜻이 있다 |

## 완료 기준

- [x] `web-session.test.ts` 11개: 성공(쿠키·no-store·빈 본문·다른 sid·쿠키로 사용자 확인), 두 번째 401, 형식 401(저장소에 안 물음), 쿠키 무시, 끝난 앱 세션 401, cutoff 401과 앱 세션 폐기, 꺼짐 404, IP 429, 저장소 예외 500, 로그에 표 없음, CORS가 헤더를 허용하지 않음
- [x] 변이 다섯(형식 검사, cutoff 확인, revoke, 한도, no-store)이 각각 잡힌다
- [x] `bun run typecheck`, biome, 전용 DB에서 BFF 시험

## 대화 기록

> **사용자**(2027-01-02): 그리고 지금 지침 개선했으니깐 개선 다 끝나면 그 기준으로 다시 네이티브 앱연동을 모든 단계를 수행해서 마무리하자. 2회차까지만 진행하라고 하는것을 철회하고 계속 진행하자. 네이티브 앱 연동이 다 될때까지

## 작업 로그

- 2027-01-02: 처리기·한도·문서를 더했다. 새 시험 11개 통과, 변이 다섯이 각각 1~2개 실패로 잡혔다. 새 코드 주석은 두지 않는다(회차 지침). auth·platform·trpc 시험 1481개 통과, 실패 10개는 main에서도 나는 로컬 Redis·종료 시험이다.
- 2027-01-02: 리뷰 반영. 시험의 새 주석을 지우고 이름으로 뜻을 드러냈다(R1). 표 조각, 429·500의 no-store, 없어진 계정을 시험에 더했다(S1~S3). 인증 문서의 500 본문과 한도의 근거를 고쳐 적었다(S4·S5).
