# T194 — 처리되지 않은 오류는 구조화된 한 줄을 남기고 끝낸다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-16
- 완료: 2026-12-16

## 배경

BFF 진입점(`apps/bff/src/index.ts`·`migrate.ts`·`revoke-user-sessions.ts`)에서 처리되지 않은 예외·거절이 나면 Bun 기본 출력이
프로세스를 끝냈다. 이 출력은 로그 형식 설정과 상관없이 여러 줄 원문이고, 오류 객체의 열거 가능한 속성을 깊이 2까지 찍는다.

실측(Bun 1.4.4, 58회차 아키텍처 노트 measure/):
- main에서 DB에 닿지 않는 채 BFF를 띄우면(`NODE_ENV=test BFF_LOG_FORMAT=json DATABASE_URL=…127.0.0.1:1`) JSON 로그를 골랐는데
  출력은 18줄 원문이었다(pg-pool 소스 6줄, errno·syscall·port·address·code 속성, 스택, Bun 버전), exit 1. 운영의 `pendingMigrations`도
  같은 최상위 거절이다(`migrateOnBoot` false).
- `{ client: { host, password: 'S3CRET' } }` 속성이 붙은 오류는 password가 그대로 찍혔다(깊이 3부터는 `[Object ...]`).
  T180이 실제 pg 오류(`err.client`)로 비밀번호 출력을 재현한 것과 같은 출력기다.
- Bun은 Node와 다르다: `uncaughtException` 리스너만 달면 실행 중 처리되지 않은 거절은 그 리스너로 오지 않고 기본 출력·exit 1로 끝난다.
  최상위 await 거절은 `uncaughtException`(origin `unhandledRejection`)으로 온다.
- 리스너가 있으면 두 이벤트 모두 프로세스가 계속 산다(exit 0) → 처리기가 직접 끝내야 한다.
- 처리기 안에서 던지면 원문 출력과 함께 exit 7로 끝난다(Node.js 문서 Exit codes 7 "Internal Exception Handler Run-Time Failure"와 같다).
- 처리기 안의 `console.error`는 stderr가 닫혀 있거나 파이프가 끊겨도 던지지 않고 exit 1로 끝났다(개발 실측) → 로거 호출은 따로 감싸지 않는다.

근거:
- Node.js `process` 문서 'uncaughtException' — "a crude mechanism for exception handling intended to be used only as a last resort",
  "The correct use of 'uncaughtException' is to perform synchronous cleanup of allocated resources … before shutting down the process.
  It is not safe to resume normal operation after 'uncaughtException'". 'unhandledRejection' 이벤트와 Exit codes(1 Uncaught Fatal Exception).
  Bun은 같은 process 이벤트 API를 따르고, 다른 점은 위 실측으로 정했다.
- OWASP Logging Cheat Sheet "Data to exclude"(접속 문자열·비밀번호 등), CWE-532(로그 파일에 민감 정보). T180이 로그에 code·message만
  싣기로 한 원칙을 처리기에도 적용한다.

## 작업 내용

- 새 파일 `apps/bff/src/platform/fatal-errors.ts`: `exitOnFatalError({ logger, exit })`가 `uncaughtException`·`unhandledRejection`을
  둘 다 듣고, 각각 `logger.error('process_fatal_error', { origin, message, stack })` 한 줄을 남긴 뒤 `exit(1)`한다.
  - `origin`: `uncaughtException`은 받은 origin 그대로, `unhandledRejection`은 그 문자열.
  - `message`: T193 `errorMessage` — 어떤 값에도 던지지 않는다.
  - `stack`: 모듈 안 `stackOf` — Error일 때만, `instanceof`·`stack` 읽기에서 던지는 값(폐기된 Proxy 등)은 없음으로 둔다.
    처리기가 던지면 exit 7이 되기 때문이다. logging.ts에 두지 않은 것은 같은 회차 T195와 파일을 나누기 위해서다(다음 후보: stack 읽기를 logging.ts로 모으기).
  - 오류 객체를 필드로 싣지 않는다(위 T180·OWASP).
  - 종료 절차(createShutdown)를 돌리지 않는다. Node 문서가 오류 뒤 재개·비동기 정리를 안전하지 않다고 하고, 망가진 상태로 shutdown 상한까지 붙잡힌다.
  - `exit`은 인자로 받는다(`shutdown.ts`와 같은 모양). 진입점은 `(code) => process.exit(code)`를 넘긴다.
- 진입점 세 곳: `createLogger(...)` 바로 다음 줄에서 건다. index.ts는 `productionConfigWarnings` 루프 앞.
- 운영 문서: `docs/operations/deployment.md` "경보 권장" 로그 이벤트에 `process_fatal_error`, `docs/operations/database.md` T180 문장 뒤에 한 문장.
- 바뀌지 않는 것: 로거를 만들기 전 실패(index.ts·revoke의 `loadConfig`·`loadRuntimeConfig` ConfigError)는 Bun 기본 출력 그대로.
  SIGTERM·SIGINT 종료 절차, migrate.ts의 `migrations_failed`·revoke의 `*_failed`처럼 처리된 실패, exit 코드 1.

기각한 대안:
- 치명 오류에 종료 절차(createShutdown) 실행 — 위 Node 문서, 망가진 상태로 shutdown 상한까지 붙잡힘.
- 로그만 남기고 계속 실행 — T180에서 기각한 "삼키기".
- `uncaughtException`만 듣기 — Bun에서 실행 중 거절을 못 받는다(실측, 변이 F2).
- index.ts에서 기동 DB 오류만 따로 잡기 — 예외 케이스 추가, 다른 충돌 경로는 그대로.

| 상태 | 사건 | 전 | 후 |
| --- | --- | --- | --- |
| 로거 만든 뒤, 실행 중 | 콜백에서 던짐 / EventEmitter `'error'` 리스너 없음 | 원문 여러 줄, 속성 깊이 2까지, exit 1 | 한 줄 origin `uncaughtException`, exit 1 |
| 실행 중 | 처리되지 않은 거절 | 같음 | 한 줄 origin `unhandledRejection`, exit 1 |
| 모듈 평가 중(최상위 await) | 기동 실패(DB 없음, migrate의 ConfigError) | 원문 | 한 줄, exit 1 |
| 어느 때나 | 문자열로 못 바꾸는 값(폐기된 Proxy 등) | 원문 | `message: [unprintable object]`, stack 없음, exit 1(7 아님) |
| 어느 때나 | Error 아닌 값(문자열 등) | 원문 | message = 그 값, stack 없음 |
| 같은 틱에 여러 치명 오류 | — | — | 처리기에 먼저 닿은 하나만 한 줄 |
| 로거 만들기 전 | ConfigError | 원문, exit 1 | 바뀌지 않음 |
| 정상 | 종료·처리된 거절 | exit 0, 줄 없음 | 바뀌지 않음 |

## 완료 기준

- [x] `platform/fatal-errors.test.ts`(자식 프로세스 9개), `migrate.test.ts` 프로덕션 DATABASE_URL 없음 행, `index.test.ts` 기동 DB 없음 행,
  `revoke-user-sessions.test.ts` Redis 주소가 아닌 REDIS_URL 행 통과
- [x] 변이 F1~F11 모두 1개 이상 실패
- [x] `grep -n "exitOnFatalError" apps/bff/src/index.ts apps/bff/src/migrate.ts apps/bff/src/revoke-user-sessions.ts` → 파일마다 import 1줄 + 호출 1줄, 호출은 `createLogger` 바로 다음 줄
- [x] typecheck·biome check·lint:deps, `scripts/ci/bff-test-no-skip.sh` 통과

## 대화 기록

> **사용자**: 회차를 10개 진행해보자

## 작업 로그

- 2026-12-16: 아키텍처 설계(58회차 PR 1). 개발 설계 동의. 설계의 코드 주석 내용은 사용자 원칙(주석은 지시할 때만)에 따라 이 문서에 둔다.
- 2026-12-16: 구현. 자식 프로세스 테스트는 `Bun.spawn`의 timeout(10초)으로 자식을 끊고 테스트 timeout은 20초로 둬,
  exit을 부르지 않는 변이(F4)가 테스트 시간 초과가 아니라 종료 코드 단언(143·0 ≠ 1)으로 실패하게 했다.
  index 진입 테스트는 CI 환경 변수를 물려받지 않게 env를 `NODE_ENV`·`BFF_LOG_FORMAT`·`DATABASE_URL`만으로 새로 만들고,
  PATH가 없으므로 자식은 `process.execPath`로 띄운다(PATH를 넣는 것보다 env가 테스트 조건만 담는다).
  migrate.test.ts는 상속 env에서 `DATABASE_URL`을 빼고 행마다 넣는다.
- 2026-12-16: 변이 10개 모두 1개 이상 실패(스크립트는 저장소 밖, 세 테스트 파일 12개 기준).

  | 변이 | 실패 수 | 실패하는 테스트(대표) |
  | --- | --- | --- |
  | F1 처리기 없음(main 동작) | 9 | 모든 치명 오류 행, migrate·index 행 |
  | F2 `uncaughtException`만 | 2 | 처리되지 않은 거절, 문자열 거절 |
  | F3 `unhandledRejection`만 | 7 | 콜백 throw, EventEmitter, 최상위 await, 폐기된 Proxy, 같은 틱, migrate·index 행 |
  | F4 exit 부르지 않음 | 9 | 모든 치명 오류 행(종료 코드 143 또는 0) |
  | F5 stack 읽기 try 없음 | 1 | 폐기된 Proxy(exit 7) |
  | F6 message를 `String(error)`로 | 8 | `Error: ` 접두가 붙는 행 전부 |
  | F7 오류 객체를 필드로 | 5 | `S3CRET` 단언 행, 폐기된 Proxy |
  | F8 exit 코드 0 | 9 | 모든 치명 오류 행 |
  | F9 migrate.ts 배선 없음 | 1 | migrate 프로덕션 DATABASE_URL 없음 |
  | F10 index.ts 배선 없음 | 1 | index 기동 DB 없음 |
  | F11 revoke 배선 없음 | 1 | revoke 진입 REDIS_URL이 Redis 주소가 아님(리뷰 반영으로 추가한 행, 아래 로그) |
- 2026-12-16: `scripts/ci/bff-test-no-skip.sh`(로컬 PostgreSQL 16·Redis): 814 pass / 0 skip / 0 fail. typecheck·biome check·lint:deps 통과.
- 2026-12-16: 리뷰 반영. F11 행의 "로거를 만든 뒤 처리되지 않는 경로가 없다"는 틀렸다. `REDIS_URL`이 Redis 주소가 아니면(예: `http://x`)
  로거를 만든 뒤 `createRedisClient`가 던진다 — 이 PR에서는 `process_fatal_error` 한 줄, 배선이 없으면 원문 여러 줄. 이 경우를 revoke 진입 테스트 한 행으로 고정했다.
  같은 틱 테스트 이름을 실제 순서대로 고쳤다(거절 둘이 먼저 생기지만 처리기에 먼저 닿는 것은 콜백 끝의 던짐이다).
  변이를 네 테스트 파일 기준으로 다시 돌려 F1~F11 모두 1개 이상 실패(F1 10, F2 2, F3 8, F4 10, F5 1, F6 9, F7 5, F8 10, F9 1, F10 1, F11 1).
  `scripts/ci/bff-test-no-skip.sh`: 815 pass / 0 skip / 0 fail.
