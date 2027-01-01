# T429 — 앱 세션이 WebView용 표를 받는 `auth.issueWebTicket`을 더한다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2027-01-02
- 완료: 2027-01-02

## 배경

T422가 표 저장소(`WebTicketStore`)를 만들었지만 표를 내는 곳이 없다. 설계(`docs/native-bridge-design.md` 5절 "표")는
앱 세션의 Bearer로만 표를 받게 한다. 표가 웹의 JS에 닿으면 XSS가 다른 기기에서 세션을 만들 수 있다.

지금 코드에서 막아야 할 것:
- `extractAccessToken`(`apps/bff/src/modules/auth/token.ts`)은 Bearer가 없으면 쿠키로 넘어간다. 그래서 `protectedProcedure`만으로는
  앱 세션과 브라우저 세션을 가를 수 없다.
- 브라우저 세션도 저장소에서는 딸린 세션이 아니라(`parentSessionId` null) `issueChild`가 부모로 받아 준다.
- tRPC 컨텍스트(`apps/bff/src/trpc/context.ts`)의 `RequestSession`에 세션 id가 없다.
- 배포 순서: T416이 모든 Pod에 배포되기 전에 딸린 세션이 생기면 옛 Pod의 회전이 관계를 지운다(인증 문서).
  T416이 배포됐는지는 코드에서 알 수 없다.

## 작업 내용

- `packages/shared/src/auth.ts`: `webTicketSchema`(64자 hex), `issueWebTicketResponseSchema`.
- `token.ts`: `readAccessCredential`이 토큰과 온 길(`bearer`/`cookie`)을 돌려준다. `extractAccessToken`은 그 위에 둔다.
- 컨텍스트: `RequestSession.sessionId`, `accessCredentialSource`.
- `auth.issueWebTicket`(`protectedProcedure` mutation):
  - `BFF_WEB_TICKETS_ENABLED`가 꺼져 있으면 404(TRPC `NOT_FOUND`).
  - `X-Client: native`이고 Bearer로 온 자격이 아니면 403(TRPC `FORBIDDEN`).
  - 사용자당 한도 `webTicketUser`(10회/10분, Redis 장애 때 메모리로 센다).
  - 세션 id로 표를 내고 `auth_web_ticket_issued` 보안 이벤트를 남긴다. 표 값은 남기지 않는다.
- 조립: `createWebTicketStore`에 세션 저장소와 같은 Redis 연결, 테스트 앱은 메모리 저장소.
- 웹 `COOKIE_EFFECT`에 `issueWebTicket: 'kept'`(타입이 요구한다).
- 문서: 인증 문서 표, 설계 "BFF에서 바꿀 것", 배포 문서와 `.env.example`의 스위치.
- 표를 쓰는 `GET /auth/web-session`은 다음 PR이다.

| 기각한 대안 | 까닭 |
| --- | --- |
| 저장소에 "앱 세션" 표시를 더해 가르기 | 스키마와 세 어댑터를 바꿔야 하고, 지금 있는 앱 세션에는 표시가 없다. 자격이 온 길이 이미 그 사실을 담는다 |
| 배포 순서를 문서로만 지키기 | T416이 배포됐는지 코드가 모른다. 스위치(기본 꺼짐)로 운영자가 켜는 때를 정한다 |
| 꺼져 있을 때 프로시저를 라우터에서 빼기 | 라우터 타입(`AppRouter`)이 설정에 따라 바뀌어 웹의 `COOKIE_EFFECT`가 흔들린다 |
| 새 `DomainError` 코드 | 웹 메시지 표와 공유 코드까지 바뀐다. 웹은 이 프로시저를 부르지 않는다 |

## 완료 기준

- [x] `web-ticket-issue.test.ts` 7개: 앱 세션의 표가 그 세션을 가리킴, 꺼짐 404, 쿠키 403, native 없음 403, 익명 401, 한도 429, 로그에 표 없음
- [x] 변이 넷(Bearer 검사 뺌, native 검사 뺌, 스위치 무시, 한도 뺌)이 각 1개씩 실패한다
- [x] `bun run typecheck`, biome, 전용 DB에서 auth·platform·trpc 테스트(알려진 로컬 실패 말고 통과)

## 대화 기록

> **사용자**(2027-01-02): 그리고 지금 지침 개선했으니깐 개선 다 끝나면 그 기준으로 다시 네이티브 앱연동을 모든 단계를 수행해서 마무리하자. 2회차까지만 진행하라고 하는것을 철회하고 계속 진행하자. 네이티브 앱 연동이 다 될때까지

## 작업 로그

- 2027-01-02: 구현과 문서. 로컬: `bun run typecheck` 통과, biome 오류 0, `web-ticket-issue.test.ts` 7개 통과, 변이 넷 확인.
  전용 DB(55416·56416)로 `src/modules/auth src/platform src/trpc`와 인증 통합 테스트 1521개 통과. 실패 10개는 이 PR 전부터 로컬에서만
  나는 Redis 끊김·종료·포트 시험이다(CI 통과). `env.test.ts`의 숫자 설정 표에 새 한도 이름을 더했다.
- 2027-01-02: 리뷰 반영. 새 코드 주석을 지우고(R1), 인증·설계 문서의 지난 문장 둘을 고쳤다(R2). `protectedProcedure`가 세션 id도 넘겨 분기를 없앴고(S1),
  다른 사용자는 한도를 따로 센다는 것과 표의 앞뒤 조각도 로그에 없다는 것을 시험에 더했다(S2·S3). IP로 세는 변이가 1개 실패로 잡힌다. auth·trpc 시험 520개 통과.
