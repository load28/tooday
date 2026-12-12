# T135 — 응답 시간 상한 만들기를 한 곳으로

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-12
- 완료: 2026-12-12

## 배경

bff는 Redis 응답을 무한히 기다리지 않게 "시간 안에 안 오면 던지기"를 다섯 곳에서 따로 짠다. 다섯 곳 모두
타이머로 거절하는 Promise를 만들고, `Promise.race`로 겨루고, 끝나면 타이머를 지우는 같은 코드다.

- `apps/bff/src/platform/redis/client.ts` 39~41행 `withCommandTimeout` (모든 명령, `.finally`로 지움)
- `apps/bff/src/platform/sse-slots.ts` 73~83행 `send`
- `apps/bff/src/platform/rate-limit/redis.ts` 54~64행 `withTimeout` (private)
- `apps/bff/src/modules/auth/session-cutoff-cache.ts` 127~137행 `withTimeout` (private)
- `apps/bff/src/platform/redis-sync-broker.ts` 252~262행 `withTimeout` (모듈 함수, 구독용)

다르게 생긴 곳은 오류 메시지뿐이다. 읽는 사람은 다섯 벌이 정말 같은지 하나씩 맞춰 봐야 하고, 타이머 정리
같은 규칙을 바꾸면 다섯 곳을 같이 고쳐야 한다. 한 곳만 고치면 동작이 갈라진다.

## 작업 내용

- `apps/bff/src/platform/timeout.ts`에 `withTimeout(promise, timeoutMs, timeoutError)` 하나를 둔다. 상한 오류는
  상한이 지났을 때만 `timeoutError()`로 만든다. 결과가 먼저 오면 타이머를 지운다.
- 다섯 곳은 이 함수를 부르고 각자의 오류(메시지·`RedisCommandTimeoutError`)만 넘긴다. 세션 cutoff 캐시는
  SSE 슬롯처럼 `send(command, args)` 하나로 Redis를 부르게 해 세 메서드가 같은 길을 쓴다.
- `withTimeout` 단위 테스트를 둔다. SSE 슬롯에는 상한 테스트가 없어 Redis 없이 도는 테스트를 하나 더한다.

기각한 대안:

- 어댑터가 `withCommandTimeout`(Proxy)으로 클라이언트를 감싸기: 구독 브로커의 `subscribe`·`unsubscribe`는 Proxy가
  일부러 상한을 걸지 않는 메서드라 따로 남는다. 오류 메시지도 어느 저장소의 상한인지 잃는다.
- `/ready`(`apps/bff/src/platform/readiness.ts`)도 합치기: 검사 함수에 `AbortSignal`을 넘겨 검사 자체를 멈추게 하는
  다른 계약이다. 이 PR의 목적(같은 코드 다섯 벌을 하나로) 밖이다.

바뀌지 않는 것: 상한 값, 오류 종류와 메시지, 호출부의 장애 처리, 화면.

## 완료 기준

- [x] `withTimeout`이 결과·실패를 그대로 넘기고, 상한이 지나면 `timeoutError`의 오류를 던지고, 먼저 끝나면 상한 오류를 만들지 않는다는 테스트
- [x] SSE 슬롯의 잡기·연장·반납이 상한 뒤 던진다는 테스트
- [x] 타이머를 안 지움, 상한 오류를 미리 만듦, 겨루지 않음, 호출부가 상한을 안 씀(SSE 슬롯·레이트 리미트·cutoff 캐시·명령 Proxy) 변이에서 테스트가 실패하거나 멈춤
- [x] bff typecheck, `biome check`, `lint:deps`, bff 전체 테스트(PG·Redis 포함) 통과

## 대화 기록

> **사용자**: 좋아 계속하고싶어 이번엔 리퍅토링이 아니라 기존 기능의 성능 개선 또는 문제해결 그리고 사람 인지부하 고려된 코드 그리고 가독성과 확장성을 고려하도록 갸선하고싶다. 리팩토링이 아님 화면의 기능 변경은 없고 내부 동작이 달라져도됨 이때 작업 원칙과 코드 작성원칙은 리팩토링과 같음 내가 멈추라고 할때까지하자
>
> **Claude**: 좋아요, 22회차부터는 개선 회차로 이어갈게요.
>
> - **목표:** 기존 기능의 성능 개선이나 문제 해결, 그리고 읽기 쉽고 확장하기 쉬운 코드예요.
> - **경계:** 화면에서 보이는 기능은 그대로 두고, 내부 동작은 바뀌어도 돼요.
> - **원칙과 절차:** 리팩토링 회차와 같아요. 설계, 개발, 리뷰 세션을 따로 두고 PR 2개씩, 지적 없고 CI 초록이면 자동 머지해요.

> **사용자**: 엔터프라이즈로 가려면 이 내용은 작업목록에 넣어놓자 개선으로 대신 무조건이 아니라 충분히 각각 기존방식대로 검토후 진행하자 아예 안해도 됨 필요하면 적합하게 적용함
>
> **Claude**: 네, 엔터프라이즈 항목들을 개선 회차 후보 목록에 넣어 둘게요. 회차마다 설계 세션이 하나씩 기존 방식대로 검토하고, 필요하고 적합할 때만 진행해요. 안 하고 넘어가도 되는 항목으로 다룰게요.
>
> - **재접속 지터 + SSE retry:** 코드만 바꾸면 돼요.
> - **변경분 나눠 받기(페이지):** API 계약이 바뀌어요.
> - **동기화 지표 수집**
> - **Redis 채널 나누기:** 인프라를 바꿔야 해요.
> - **tasks (user_id, position) 인덱스:** 마이그레이션이 필요해요.
> - **테넌트 구분·변경 이력(감사) 테이블**
>
> **Claude**: 다음 회차 설계 지시문부터 이 목록과 원칙을 넣을게요.

## 작업 로그

- 2026-12-12: 응답 시간 상한을 `platform/timeout.ts`의 `withTimeout` 하나로 모으고 다섯 곳이 부르게 했다.
  검증: bff tsc, `biome check`, `lint:deps`, bff 전체 테스트(PG·Redis 포함) 통과.
