# T159 — SSE 상한 초과 경로의 연결 수 반환과 보안 로그 scope를 테스트로 고정

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-13
- 완료: 2026-12-13

## 배경

`apps/bff/src/app.ts`의 SSE 라우트는 먼저 이 인스턴스의 연결 수(`sseConnections.tryAcquire`)를 잡고, 슬롯 저장소(`deps.sseSlots`)가
모든 인스턴스 합계 상한으로 거절하면 `lease.release()`로 돌려준 뒤 `deferOverLimit('global')`로 답한다. 이 반환을 지키는
테스트가 없다. 반환이 빠지면 그 사용자의 연결 수가 이 인스턴스에서 거절마다 1씩 남아, 쌓이면 그 인스턴스에서 SSE를 열 수 없다.
main `2bf5529`에서 전역 경로의 `lease.release()`를 지워도 bff 테스트는 통과한다.

보안 로그 `rate_limited`의 `scope`(`'instance'`·`'global'`)도 아무 테스트가 보지 않는다. main `2bf5529`에서 전역 경로를
`deferOverLimit('instance')`로 바꿔도 테스트는 통과한다. 실제 Redis를 쓰는 `multi-instance.test.ts`의 전역 상한 테스트는
거절 응답의 본문은 보지만, 거절한 인스턴스의 연결 수와 로그는 보지 않는다.

## 작업 내용

- `apps/bff/src/auth-abuse.test.ts`만 바꾼다.
  - `setup`에 `sseSlots?: SseSlotStore` 옵션을 더해 `createApp`에 넘긴다.
  - 새 테스트: 늘 상한인 슬롯 저장소 스텁(`acquire`가 `false`)으로 첫 연결을 열어, 본문이 정확히 `retry: 30000\n\n`,
    `sseConnections.count(user.id)`가 0, `rate_limited` 로그 필드에 `scope: 'global'`이 있는지 본다.
  - 기존 보안 로그 테스트("SSE 상한 초과도 rate_limited로 남긴다")에 `scope: 'instance'`를 더한다.
- 스텁이라 Redis 없이 돈다. 실제 Redis 경로의 본문은 `multi-instance.test.ts`가 그대로 본다.

기각한 대안: `multi-instance.test.ts`(실제 Redis)에서 연결 수를 보기. Redis가 없는 환경에서는 건너뛰고, 거절을 만들려면 다른
인스턴스의 연결을 먼저 열어야 해 테스트가 길어진다. 반환 여부는 저장소 구현과 무관하게 라우트가 지켜야 하는 계약이다.

바뀌지 않는 것: 앱 코드, API, 화면, 보안 로그 필드, 상한 값.

## 완료 기준

- [x] 전역 경로의 `lease.release()` 제거, `scope` 두 값 맞바꿈, `scope` 필드 제거, 전역 경로를 본문 없는 429로 바꿈,
  전역 경로 `scope`를 `'instance'`로 바꿈이 각각 실패한다
- [x] bff typecheck, `biome check`, lint:deps, bff 전체 테스트 통과(PG_TEST_URL, REDIS_TEST_URL)

## 대화 기록


> **사용자**: 좋아 계속하고싶어 이번엔 리퍅토링이 아니라 기존 기능의 성능 개선 또는 문제해결 그리고 사람 인지부하 고려된 코드 그리고 가독성과 확장성을 고려하도록 갸선하고싶다. 리팩토링이 아님 화면의 기능 변경은 없고 내부 동작이 달라져도됨 이때 작업 원칙과 코드 작성원칙은 리팩토링과 같음 내가 멈추라고 할때까지하자
>
> [중략]
>
> **사용자**: 멈춘 회차를
> 계속해보자 멈추는건 내가 지시하겠음
>
> [중략]
>
> **사용자**: 앞으로 3개의 회차만 더하고 멈추자

## 작업 로그

- 2026-12-13: 아키텍처 설계(40회차). 초안 diff를 main 2bf5529에 적용해 확인했다.
- 2026-12-13: 구현. 초안 diff를 적용하고, 새 테스트의 본문 기대값을 계약 값인 리터럴 `retry: 30000\n\n`으로 바꿨다.
  `auth-abuse.test.ts`·`multi-instance.test.ts`(Redis 7)로 변이를 확인했다: 전역 경로 `lease.release()` 제거 1 fail,
  `scope` 두 값 맞바꿈 2 fail, `scope` 필드 제거 2 fail, 전역 경로를 본문 없는 429로 2 fail, 전역 경로 `scope`를
  `'instance'`로 1 fail. 앞의 두 변이를 함께 넣어도 main 2bf5529의 테스트는 통과한다.
- 2026-12-13: 검증. bff typecheck, `biome check`, lint:deps 통과, bff 전체 637 pass / 0 fail(PG16·Redis 7 로컬, 전용 테스트 DB).
