# T282 — 정리 작업의 실행기를 빠뜨리면 타입 검사가 막는다

- 상태: 진행중 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-23
- 완료: -

## 배경

BFF에는 오래된 행을 지우는 주기 작업이 셋 있다. 여러 Pod 가운데 한 곳에서만 돌게 하는 것은 실행기 `runJob`이다. 운영은 DB의 advisory lock을 쥐고 돌리는 `lockedJobRunner(db)`를 넘긴다(`apps/bff/src/index.ts:94`).

만료 토큰과 삭제 표식(tombstone) 작업에서는 이 실행기가 선택 인자였다. 빠뜨리면 잠금 없이 바로 돌았다(main 58c9c93 기준).

- `apps/bff/src/modules/auth/refresh-token-sweeper.ts:14`
- `apps/bff/src/modules/task/tombstone-sweeper.ts:35`
- `apps/bff/src/platform/periodic-job.ts:11`(선택 인자), `:25`(잠금 없는 기본값)

그래서 `index.ts`에서 두 작업의 `runJob`을 지워도 타입 검사와 BFF 테스트가 모두 통과했다(#295의 리뷰가 찾았고 CI 실행 51259102487에서 쟀다). 빠지면 Pod마다 같은 정리를 돌린다. `SKIP LOCKED`라 같은 행을 두 번 지우지는 않지만 DB의 부하가 Pod 수만큼 는다. 감사 기록 작업은 T248부터 필수 인자다.

## 작업 내용

목적 하나: 실행기를 빠뜨릴 수 없게 한다.

- `PeriodicJobOptions`, `StartRefreshTokenSweepOptions`, `StartTombstoneSweepOptions`의 `runJob`을 필수로 하고, 잠금 없는 기본값을 지운다.
- 잠금이 필요 없는 테스트는 `platform/testing.ts`의 `runWithoutLock`을 넘긴다. 잠금 없이 돈다는 것이 부르는 쪽에 보인다.

### 바뀌는 동작

없다. 운영의 `index.ts`는 이미 셋 모두에 `lockedJobRunner(db)`를 넘긴다. 작업의 이름(잠금의 열쇠), 주기, 로그, 실패 처리도 그대로다.

### 테스트

- **빠뜨리기:** 작업 셋과 `startPeriodicJob`에 `@ts-expect-error` 테스트를 하나씩 둔다. 한 곳만 다시 선택 인자로 돌리고 기본값을 넣으면 부르는 쪽의 타입 검사로는 보이지 않아서다.
- **잠금 없는 실행기를 넘기기, 이름이 겹치거나 바뀌기:** 타입이 막지 못한다. `index.test.ts`에서 앱을 실제로 켜서 본다.
  1. 테스트가 `refresh_tokens`, `tasks`, `audit_events`를 잠가 세 정리를 붙잡는다.
  2. 세 정리가 모두 표 앞에서 멈출 때까지 `pg_locks`를 살핀다.
  3. 그때 앱이 쥔 advisory lock 셋을 이름으로 본다.

### 설계의 시안과 다른 점

- **표를 잠근 트랜잭션에서 직접 살핀다.** 테스트 DB의 연결은 10초 넘게 쉬는 트랜잭션을 끊는다(`TEST_PG_TIMEOUTS`). 시안은 다른 연결로 최대 20초를 살펴서, 앱이 10초 안에 켜지지 않으면 표 잠금이 먼저 풀렸다.
- **"잠금 셋이 보일 때까지"가 아니라 "세 정리가 표 앞에서 멈출 때까지" 기다린다.** 잠금만 쥐고 일하지 않는 앱을 우연히 통과시키지 않는다. 잠금 없는 앱은 기다리지 않고 바로 실패한다.
- **지금 DB의 잠금만 센다.** advisory lock은 DB마다 따로다. 같은 서버의 개발용 DB에 붙은 앱이 같은 이름의 잠금을 쥐어도 세지 않는다.

### 기각한 대안

- 다른 연결이 잠금을 쥔 채 앱을 켰다 끄고 행이 남았는지 보기: 앱이 지우기 전에 꺼져 삭제 표식과 감사 기록의 변이를 놓쳤다(설계에서 확인).
- 인증 테스트의 `waitForLockWaiters` 쓰기: 이 도우미는 `pg_stat_activity`를 읽는다. 한 트랜잭션 안에서는 처음 읽은 값이 끝까지 그대로라, 표를 잠근 트랜잭션에서 부르면 뒤에 온 대기를 보지 못한다(PostgreSQL 16에서 확인). 상한 없이 기다리는 것도 다르다. 앱이 켜지지 않으면 자식 프로세스를 끄지 못한다.

근거: [PostgreSQL 16 pg_locks](https://www.postgresql.org/docs/16/view-pg-locks.html)(두 정수 키는 `classid`와 `objid`에 있고, advisory lock은 DB마다 따로다), [명시적 잠금](https://www.postgresql.org/docs/16/explicit-locking.html)(`EXCLUSIVE`는 `FOR UPDATE`가 잡는 `ROW SHARE`와 부딪힌다), [idle_in_transaction_session_timeout](https://www.postgresql.org/docs/16/runtime-config-client.html).
