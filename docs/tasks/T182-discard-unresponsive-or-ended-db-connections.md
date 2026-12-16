# T182 — 응답하지 않거나 세션이 끝난 DB 연결을 풀에 돌려보내지 않는다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-16
- 완료: 2026-12-16

## 배경

- 빌려 간 연결이 응답을 받지 못하면 쿼리 promise가 끝나지 않는다. Kysely(`postgres-driver.js`)는 쿼리가 끝나야 반납하므로 그 연결은 풀 슬롯을 영구히 쥔다.
  준비 확인이 2초에 포기한 쿼리도 연결을 쥔 채 남는다. 실측(52회차 아키텍처, TCP 프록시가 바이트를 버림, 풀 크기 1): 프록시를 되살려도 다음 쿼리가 계속
  `timeout exceeded when trying to connect`로 실패했다.
- node-postgres `query_timeout`은 비파이프라인 연결에서 콜백만 오류로 끝내고 연결은 남긴다(pg 8.23.1 `lib/client.js` 702~731행, 소켓 destroy는 `this.pipeline`일 때만).
- 쿼리가 도는 중 서버가 세션을 끝내면(`pg_terminate_backend`·재시작) pg `client.js` `_handleErrorMessage`는 오류를 그 쿼리로만 넘기고 `_queryable`을 바꾸지 않는다.
  Kysely는 쿼리 오류에도 `release(false)`로 반납하고, pg-pool `_release`(`index.js` 384~393행)는 `err || !client._queryable || client._ending`일 때만 버린다.
  그래서 소켓 닫힘보다 반납이 먼저면 연결이 풀로 돌아가 다음 요청 하나가 `Connection terminated unexpectedly`로 실패한다(T180 문서의 남은 경주, 실측 20번 중 4번).
- 표준 근거: pgjdbc `socketTimeout`("If reading from the server takes longer than this value, the connection is closed."),
  HikariCP wiki "Rapid Recovery"(빌려 간 연결은 풀이 손쓸 수 없어 OS TCP 타임아웃까지 묶인다, 드라이버 상한은 가장 긴 문장의 2~3배 또는 30초 중 긴 쪽),
  node-postgres Pool 문서 "releasing clients"(`release(true)`면 풀이 그 클라이언트를 끊고 버린다),
  PostgreSQL 문서 Message Severity Levels(FATAL은 그 세션을, PANIC은 모든 세션을 끝낸다)와 프로토콜 ErrorResponse `S` 필드.

## 작업 내용

1. 새 `apps/bff/src/platform/db/pool-lease.ts` `leasingPool(pool, { responseTimeoutMs, logger })`: Kysely `PostgresPool`을 감싸 빌려 주는 연결마다
   - 쿼리 응답에 상한을 건다(`withTimeout`). 넘기면 `DatabaseResponseTimeoutError`, `database_query_timeout`(warn, `timeoutMs`) 1줄, 연결을 망가짐으로 표시한다.
   - severity `FATAL`·`PANIC` 오류를 받으면 같은 오류를 그대로 던지고 망가짐으로 표시한다.
   - 망가진 연결은 다음 쿼리를 보내지 않고 처음 원인 오류로 거절하며(트랜잭션 rollback·잠금 해제의 실패가 원인을 가리지 않게), 반납 때 `release(true)`로 버린다. 그 밖의 오류(제약 위반·`statement_timeout` 등)는 지금처럼 풀로 돌려보낸다.
   - `responseTimeoutMs`가 null이면 상한 없이 기다린다(세션 종료 규칙은 그대로).
   - 커서 쿼리는 상한을 거치지 않으므로 거절한다(지금 쓰지 않음). `processID`·`Client`·`options`·`end`는 감싼 풀의 것을 그대로 쓴다.
2. `postgres.ts` `databaseFromPool`이 풀을 `leasingPool`로 감싸 `PostgresDialect`에 넘긴다. T180 리스너는 그대로 `pg.Pool`에 둔다.
   요청 풀(`createPostgresDatabase`, `revoke-sessions` 포함)은 `timeouts.queryResponseTimeoutMs`, 마이그레이션 연결은 null(문장 시간 상한이 없음).
   `buildPoolConfig`·`createPostgresMigrationDatabase`는 응답 상한을 쓰지 않으므로 `Omit<PgTimeoutsConfig, 'queryResponseTimeoutMs'>`를 받는다
   (`migrate.ts`·마이그레이션 테스트 리터럴은 그대로).
3. `config.ts`: `PgTimeoutsConfig.queryResponseTimeoutMs`(필수), env `BFF_PG_QUERY_RESPONSE_TIMEOUT_MS` 기본 30초.
   `BFF_PG_STATEMENT_TIMEOUT_MS` 이하면 `ConfigError`(서버가 문장을 끊기 전에 연결을 버리지 않게). 요청 풀 설정 리터럴을 쓰는 테스트에 값을 더한다.
4. `.env.example` 한 줄, `docs/operations/database.md` 풀 설정 표 한 행, T180 절의 "쿼리가 도는 중" 행·로그 줄 수 고침과 "아직 막지 않는다" 문단 삭제, 새 절.

기각:
- pg `query_timeout`만 켜기: 연결을 남겨 다음 쿼리가 막힌 연결 뒤에 줄을 선다.
- Kysely abort signal: 호출처마다 바꿔야 하고, 취소는 별도 제어 연결(`pg_cancel_backend`)이라 사라진 서버에는 소용없다.
- 오류 코드 목록(`57P01`·`57P02`…)으로 세션 종료 판단: 예외 목록이다. 세션 종료의 정의는 severity다.
- pg `keepAlive`: 살아 있는데 응답하지 않는 경우(중간 장비)는 못 잡는다. 상한은 두 경우를 모두 덮는다. 마이그레이션 연결의 클라이언트 keepalive는 다음 후보(G2).

바뀌지 않는 것: 풀 설정·세션 파라미터, T180 리스너와 로그, 그 밖의 오류에서 연결 재사용, DB에 닿지 않을 때의 연결 실패 경로, 화면 기능.

## 완료 기준

- [x] `pool-lease.test.ts` 12개(가짜 클라이언트, 끝나지 않는 promise는 결과 값 비교): 상한 초과·처리되지 않은 거절 없음·상한 안 성공·상한 없음,
  FATAL·PANIC·상한 없는 연결의 FATAL·ERROR(바꾸지 않는 쪽)·호출자 discard, 커서 거절·pid·풀 속성 위임
- [x] `postgres.test.ts` 실제 PostgreSQL 4개: 상한 초과 뒤 새 연결, 트랜잭션 안 상한 초과가 `DatabaseResponseTimeoutError`로 끝남, 도는 쿼리 세션 종료(severity FATAL·57P01) 뒤 바로 반납해도 새 연결, 마이그레이션 연결은 상한이 든 설정을 받아도 상한 없음
- [x] `config.test.ts`: 기본 30초, env 조정, statement 이하(같은 값 포함) 거절, 1 미만·숫자 아님 거절
- [x] 변이 22개가 모두 실패한다(아래 작업 로그)
- [x] bff 전체 테스트(PG+Redis), typecheck, biome, lint:deps 통과
- [ ] PR CI 통과

## 대화 기록

> **사용자**: 회차를 10개 진행해보자

## 작업 로그

- 2026-12-16: 아키텍처 설계(52회차). 개발 보완: `buildPoolConfig`·마이그레이션 연결은 응답 상한 없는 타임아웃 타입을 받는다(아키텍처 동의).
- 2026-12-16: 구현. 실제 PostgreSQL 16·Bun 1.4.4에서 확인:
  - 도는 쿼리 세션 종료 뒤 바로 반납하는 테스트는 20회 반복 20 pass, `leasingPool`을 빼면 20회 모두 실패(같은 pid를 다시 받음).
  - 상한 300ms·`pg_sleep(3)`: 302ms에 `DatabaseResponseTimeoutError`, 다음 쿼리는 새 연결(약 6ms), 로그는 `database_query_timeout` 1줄,
    옛 서버 세션은 문장이 끝난 뒤 사라짐.
  - 세션 종료 뒤 반납이 먼저인 경우 `database_connection_error`는 10회 모두 0줄(연결을 반납 때 끝내므로) — 운영 문서의 로그 줄 수를 그에 맞게 고쳤다.
  - 변이 21개(모두 실패): 타임아웃 때 표시 제거, 반납이 표시 무시, 망가져도 쿼리 보냄, FATAL 검사 제거, PANIC 빠짐, FATAL 빠짐, 모든 오류에 표시,
    `withTimeout` 제거, `await` 제거(상한 경로·상한 없는 경로), 원래 promise에 처리기 없음, warn 제거, 커서 통과, `processID` 고정, `Client` 안 넘김,
    요청 풀 상한 null, 마이그레이션에도 상한, lease 우회, 설정 `<=`→`<`, 설정 검증 제거, 기본값 변경.
    처음엔 "`await` 제거(상한 없는 경로)"가 살아남아 상한 없는 연결의 FATAL 단위 테스트를 더했다.
- 2026-12-16: 리뷰 반영 2건(리뷰·아키텍처 대조 같은 결론, 동의).
  1. 망가진 연결의 다음 쿼리를 일반 오류로 거절하면 Kysely가 트랜잭션 rollback 실패 오류를 원래 오류 대신 던진다(`kysely.js` 746~754행,
     `postgres-driver.js` `rollbackTransaction`). 원인 오류를 기억해 다음 쿼리에 그대로 다시 던지게 바꿨다. 단위 테스트는 다음 거절이 원래 오류와 같은 객체인지,
     실서버 테스트는 트랜잭션 안 상한 초과가 `DatabaseResponseTimeoutError`로 끝나는지 본다. 변이 "일반 Error로 거절"은 둘 다 실패(5 fail).
  2. 운영 문서의 버린 연결의 서버 세션 정리 문장을 "서버에 닿을 때 / 닿지 않을 때(중간 장비)"로 고쳤다.
