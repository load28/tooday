# T180 — DB 서버가 연결을 끊어도 BFF 프로세스가 살아 있게 한다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-16
- 완료: 2026-12-16

## 배경

- `apps/bff/src/platform/db/postgres.ts` `databaseFromPool`이 만든 `pg.Pool`에 오류 리스너가 없다.
  서버가 연결을 끊으면(장애 조치·재부팅·`pg_terminate_backend`) 클라이언트가 `'error'`를 내고, 듣는 쪽이 없어 처리되지 않은 오류로 프로세스가 끝난다.
- pg-pool 3.14 `index.js`: 놀고 있는 연결에는 풀 리스너(`makeIdleListener`)를 달아 오류를 풀의 `'error'`로 다시 내고(듣는 쪽 없으면 던짐),
  빌려 줄 때(`_acquireClient`) 그 리스너를 뗀다. 반납 때(`_release`) 다시 단 뒤 `'release'`를 낸다. 풀 리스너는 오류에 `err.client`를 붙인다.
- 재현(main 32907c4, 요청 풀의 놀던 연결을 `pg_terminate_backend`): 프로세스 exit 1, 오류 출력에 클라이언트 연결 설정이 실려 `password`가 찍혔다.
- node-postgres 공식 문서(Pool `'error'` 이벤트): 놀고 있는 클라이언트가 오류를 내면 풀이 이 이벤트를 내고, 듣지 않으면 프로세스가 끝난다.
  빌려 간 클라이언트의 오류는 그 클라이언트에서 처리해야 한다(Client `'error'` 이벤트).

## 작업 내용

1. `postgres.ts`: `databaseFromPool(config, logger)`가 풀 `'error'`(놀 때)와, `'acquire'`~`'release'` 동안의 클라이언트 `'error'`(빌려 간 동안)를 듣는다.
   로그는 `database_connection_error`(warn) 한 이벤트에 `code`(문자열일 때만)·`message`만 싣는다. 오류 객체를 통째로 싣지 않는다(`err.client`에 연결 설정).
   `createPostgresDatabase`·`createPostgresMigrationDatabase` 옵션에 `logger: Logger`(필수)를 더한다.
2. 호출처: `index.ts`(요청 풀·부팅 마이그레이션), `migrate.ts`, `revoke-user-sessions.ts`는 자기 로거를 넘긴다.
   테스트 헬퍼(`platform/db/testing.ts`)와 db 테스트는 `platform/testing.ts`의 새 `silentLogger`를 넘긴다. 다른 테스트 파일의 지역 `silentLogger`는 그대로 둔다.
3. `postgres.test.ts`: 자식 프로세스에서 실제 PostgreSQL로 세 경우 × 요청 풀·마이그레이션 연결(6개). 끊는 동작은 모듈 평가 뒤(`setTimeout` 안)에 한다.
   기다림은 시간 대신 로그 수로 하고, 자식이 알게 된 백엔드 pid는 테스트가 실패해도 부모가 모두 끊는다.
   - 놀던 연결: exit 0, 로그 정확히 1줄 `{ code: '57P01', message }`, 다음 쿼리 pid가 다름.
   - 빌려 간 연결(쿼리 사이): exit 0, 로그 1~2줄(첫 줄 `57P01`, 필드는 code·message만), 같은 연결의 다음 쿼리 거절, 반납 뒤 pid가 다름.
   - 도는 쿼리: exit 0, 쿼리 `57P01` 거절, 빌려 간 동안 소켓 닫힘 로그 정확히 1줄 `{ message }`, 반납 뒤 pid가 다름.
4. `docs/operations/database.md`에 "서버가 연결을 끊을 때 (T180)" 절.

기각: `process.on('uncaughtException')`으로 삼키기(원인 경로가 아니라 모든 오류를 덮는다), 리스너만 달고 로그 없이 무시(장애 조치 흔적이 사라진다),
`'connect'`에 영구 클라이언트 리스너(놀던 연결에서 풀 리스너와 함께 불려 한 사건이 두 줄이 된다).

바뀌지 않는 것: 풀 설정·타임아웃, 쿼리 오류 전달, DB에 닿지 않을 때의 연결 실패 경로, 부팅 `pendingMigrations` 실패.

범위 밖(다음 후보로 넘김):
- 쿼리가 도는 중에 끊긴 연결은 `57P01`이 쿼리 오류로만 전달돼 소켓 닫힘 전까지 연결이 쿼리 가능으로 남는다.
  요청이 그보다 먼저 반납하면 풀로 돌아가, 그 사이에 빌린 다음 요청 하나가 `Connection terminated unexpectedly`로 실패할 수 있다(로컬 재현 5번 중 2번).
  막으려면 빌려 간 연결을 반납 때 버릴지 판단하는 자리가 필요하다(클라이언트 쪽 쿼리 상한 후보와 같은 `databaseFromPool`).
- 서버가 끊는 메시지 없이 사라진 경우(클라이언트 쪽 쿼리 상한 후보).

## 완료 기준

- [x] 위 테스트 통과(실제 PostgreSQL)
- [x] 변이 7개가 모두 실패한다: 리스너 전부 없음(main), 풀 `'error'` 없음, `'acquire'` 없음, 반납 때 떼지 않음, 오류 객체 통째 로그, `code` 빠짐, 마이그레이션 연결만 리스너 없음
- [x] bff 전체 테스트(PG+Redis), typecheck, biome, lint:deps 통과
- [ ] PR CI 통과

## 대화 기록

> **사용자**: 회차를 10개 진행해보자

## 작업 로그

- 2026-12-16: 아키텍처 설계(51회차).
- 2026-12-16: 구현. main에서 exit 1과 `password` 출력을 재현했다. 설계 초안의 "도는 쿼리" 테스트는 반납과 소켓 닫힘의 순서에 따라 다음 쿼리가 끊긴 연결을 받아
  5번 중 2번 실패했다(pg 8.23 `client.js` `_handleErrorMessage`: 도는 쿼리가 있으면 오류를 쿼리로만 넘기고 `_queryable`을 바꾸지 않는다).
  그래서 테스트는 빌려 간 동안 소켓 닫힘 로그를 기다린 뒤 반납하고, 그 경주는 범위 밖으로 문서에 적었다.
  `postgres.test.ts -t T180` 15회 반복 6 pass / 0 fail. 변이 7개(2회 반복 같은 결과): 리스너 전부 없음 6 fail, 풀 error 없음 2 fail, acquire 없음 4 fail,
  반납 때 떼지 않음 2 fail, 오류 객체 통째 6 fail, code 빠짐 4 fail, 마이그레이션만 리스너 없음 3 fail.
  bff 전체 684 pass / 0 skip / 0 fail(PG 16 + Redis), `tsc --noEmit`·biome·lint:deps 통과.
