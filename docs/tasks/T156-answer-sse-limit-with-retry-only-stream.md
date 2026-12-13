# T156 — SSE 동시 연결 상한 초과를 재접속 대기만 담은 스트림으로 답함

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-13
- 완료: 2026-12-13

## 배경

사용자당 SSE 동시 연결 상한(기본 5)을 넘으면 `apps/bff/src/app.ts`의 SSE 라우트가 429와 `Retry-After`를 준다.
EventSource는 상태 코드를 읽지 못하고, 200이 아닌 응답은 연결을 실패로 끝낸다(CLOSED + error, 다시 붙지 않음).
웹 `apps/web/src/app/task-events.ts`는 CLOSED error를 인증 만료일 수 있다고 보고 `refreshSession()`을 부른다.
그래서 상한을 넘은 탭(6번째 탭부터)은 재접속할 때마다(대기는 첫 회 0~30초, 그 뒤 0~60초 무작위) 리프레시 토큰을 실제로 회전시킨다.
불필요한 DB 쓰기, 리프레시 IP 한도 소모, 탭 사이 회전 경합이 생긴다.

WHATWG HTML Living Standard, Server-sent events:

- 응답이 200이 아니거나 Content-Type이 text/event-stream이 아니면 "fail the connection". "Once the user agent has failed
  the connection, it does not attempt to reconnect."
- 200 응답의 본문이 끝나면 "reestablish the connection": readyState를 CONNECTING으로 바꾸고 error를 보낸 뒤
  "Wait a delay equal to the reconnection time of the event source" 하고 다시 연결한다.
- `retry` 필드 값이 숫자뿐이면 reconnection time이 된다. data 버퍼가 비면 이벤트를 보내지 않는다.

웹은 CONNECTING error를 이미 무시한다(`source.readyState !== EventSource.CLOSED`면 return).

## 작업 내용

- `apps/bff/src/app.ts`: 상한 초과(인스턴스·전역 둘 다) 응답을 429에서 `retry: 30000`만 담은 200 SSE 스트림으로 바꾼다.
  구독·change 이벤트·연결 슬롯 없이 바로 닫는다. 보안 로그(`rate_limited`, `rule: sseConnections`, `scope`)는 그대로 남긴다.
  상수 `SSE_LIMIT_RETRY_AFTER_SECONDS = 30`을 `SSE_LIMIT_RETRY_MS = 30_000`으로 바꾼다.
- hono `writeSSE`는 늘 `data:` 줄을 써서 빈 이벤트가 생기므로 `stream.write`로 `retry` 필드만 쓴다.
- CORS의 `Retry-After` 노출은 다른 429 응답이 쓰므로 그대로 둔다.
- 테스트: 인스턴스 상한(auth-abuse), 전역 상한(multi-instance, Redis), 보안 로그 테스트에서 초과 응답 본문을 정확히 고정한다.
- 문서: `docs/security/incident-response.md`의 `rate_limited` 행에 SSE 상한 응답 방식을 적는다.

기각: 204로 재접속을 막기. 브라우저가 다시 붙지 않아 다른 탭이 닫혀도 이 탭은 동기화 신호를 받지 못한다.

바뀌지 않는 것: 웹 코드, 화면, 상한 값, 보안 로그, 다른 429 응답.

## 완료 기준

- [x] 6번째 연결이 200, `text/event-stream`, 본문이 정확히 `retry: 30000\n\n`
- [x] 전역 상한 경로만 429로 남기는 변이, change 이벤트도 보내는 변이, 보안 로그를 빼는 변이가 각각 실패한다
- [x] typecheck / biome / lint:deps / bff 전체 테스트(PG·Redis 포함, skip 0)

## 대화 기록

> **사용자**: 좋아 계속하고싶어 이번엔 리퍅토링이 아니라 기존 기능의 성능 개선 또는 문제해결 그리고 사람 인지부하 고려된 코드 그리고 가독성과 확장성을 고려하도록 갸선하고싶다. 리팩토링이 아님 화면의 기능 변경은 없고 내부 동작이 달라져도됨 이때 작업 원칙과 코드 작성원칙은 리팩토링과 같음 내가 멈추라고 할때까지하자
>
> [중략]
>
> **사용자**: 앞으로 3개의 회차만 더하고 멈추자

## 작업 로그

- 2026-12-13: 아키텍처 설계(39회차). 초안 diff를 main c870232에 적용해 확인했다.
- 2026-12-13: 구현. 초안 diff를 그대로 적용했다. WHATWG HTML Server-sent events 절과 hono 4.13.23 `streamSSE`·`writeSSE`
  구현을 대조했다.
- 2026-12-13: 검증. typecheck·biome·lint:deps 통과, bff 634 pass / 0 fail / skip 0(PG16·Redis 7). 변이 5개가 각각 실패했다:
  전역 경로만 429(1 fail), 인스턴스 경로만 429(3 fail), change 이벤트도 보냄(4 fail), 보안 로그 뺌(1 fail), 응답에 쓰는 `retry` 값을 3000으로 바꿈(4 fail).
- 2026-12-13: 리뷰 반영. 6번째 연결 테스트의 기대값을 리터럴 `retry: 30000\n\n`으로 바꿔 상수를 3_000으로 바꾼 변이도 실패하게 했다(1 fail). bff 636 pass / 0 fail.
  배경의 재접속 대기를 웹 `fullJitterDelayMs` 실제 범위(첫 회 0~30초, 그 뒤 0~60초)로 고쳤다.
