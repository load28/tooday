# T198 — DB·Redis 주소는 한 번 읽은 값으로 검사하고 쓴다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-16
- 완료: 2026-12-16

## 배경

`apps/bff/src/platform/config.ts`는 같은 env를 여러 규칙으로 읽었다. 검사가 본 값과 실제로 쓰는 값이 달라서, 검사를 통과한 설정이 검사가 막으려던 동작을 했다.

- DATABASE_URL
  - 프로덕션 검사(`assertProductionConfig`)는 원래 문자열을 `!databaseUrl`로 봤다. 사용은 `nonEmpty(env.DATABASE_URL) ?? DEV_DATABASE_URL`이었다.
  - 그래서 `NODE_ENV=production DATABASE_URL='   '`은 검사를 통과하고 개발용 로컬 DB 주소(`DEV_DATABASE_URL`)로 붙으려 했다.
  - 같은 입력에 `loadDatabaseUrl`(migrate가 쓴다)은 던졌다. 메시지도 두 벌이었다(`loadDatabaseUrl`은 짧은 문장, `assertProductionConfig`는 긴 문장).
  - `BFF_REQUIRE_TLS_BACKENDS=true`이면 "sslmode가 없다"로 막혔다. 원인(필수값 누락)과 다른 메시지다.
- REDIS_URL
  - 프로덕션 검사와 경고는 `nonEmpty(env.REDIS_URL)`, 사용은 `env.REDIS_URL ?? null`이었다.
  - 프로덕션 `REDIS_URL='   '` + `BFF_SINGLE_INSTANCE=true`: 경고는 "REDIS_URL 미설정, 레이트 리밋을 인스턴스 메모리에서 센다"인데 `config.redisUrl`은 `'   '`였다.
  - `createRedisClient`(`platform/redis/client.ts`)는 `maxRetries`를 u32 상한으로 둔다. 그래서 이 Pod는 메모리 대체 대신 붙지 못하는 Redis 클라이언트로 재연결을 계속한다.
  - 개발에서 `''`·`'   '`도 그대로 `config.redisUrl`이 됐다. 다만 `''`는 받는 쪽이 `!url`로 걸러 결과가 null과 같았다.
- `productionConfigWarnings(env)`는 env를 다시 읽었다. 읽기 규칙이 한쪽만 바뀌면 다시 어긋날 자리였다.

실측(Bun 1.4.5, `bun:RedisClient`, 로컬 redis-server 6379, `maxRetries: 0`):

| URL | 결과 |
| --- | --- |
| `'   '` | `Connection closed` (기본 localhost:6379에도 붙지 않음) |
| `'  redis://127.0.0.1:6379\n'` | 붙음, PING → PONG |
| `'redis://127.0.0.1:6379'` | 붙음, PING → PONG |

앞뒤 공백·줄바꿈이 있어도 Bun은 같은 주소로 붙는다. 그러므로 공백을 떼도 붙는 주소는 바뀌지 않는다.

## 작업 내용

주소를 `loadConfig` 안에서 한 번 읽고, 프로덕션 검사·사용·경고가 모두 그 값을 본다.

- `loadDatabaseUrl`의 프로덕션 오류 메시지를 index·revoke가 내던 긴 문장 하나로 모은다:
  `DATABASE_URL은 프로덕션에서 필수다 (미설정 시 개발용 로컬 DB로 붙는 것을 막는다).`
- `loadConfig`
  - `const databaseUrl = loadDatabaseUrl(env)`, `const redisUrl = nonEmpty(env.REDIS_URL)`를 프로덕션 검사 전에 둔다.
  - 둘을 `assertProductionConfig`에 넘기고, 반환 객체도 같은 두 값을 쓴다.
- `assertProductionConfig`
  - 인자 `databaseUrl: string`, `redisUrl: string | null`을 받는다.
  - 자체 DATABASE_URL 누락 검사와 REDIS_URL 재읽기를 지운다.
  - 첫 오류 순서는 그대로다. DATABASE_URL 누락은 `loadDatabaseUrl`이 검사보다 앞에서 던지므로 여전히 가장 먼저 나온다.
- `productionConfigWarnings`
  - env 대신 `loadConfig` 결과(`isProduction`·`trustedProxyHops`·`redisUrl`·`databaseUrl`)를 받는다.
  - 호출처는 `apps/bff/src/index.ts` 한 곳이고, `productionConfigWarnings(config)`로 바꾼다.
- 받는 쪽(`createRedisConnections`의 `if (!url)`, `createSyncBroker`의 `if (!redisUrl)`, `revoke-user-sessions.ts`의 `config.redisUrl ?`)은 그대로 둔다.
  모두 값이 비었는지만 보므로, `''`가 null이 되어도 뜻이 같다.

| 값 | 전: 검사 규칙 | 전: 사용 규칙 | 전 결과 | 후 결과 |
| --- | --- | --- | --- | --- |
| 프로덕션 `DATABASE_URL='   '` | 원래 문자열 비었나 | 공백 떼고 없으면 개발 주소 | 기동, 개발용 로컬 DB 주소 | 필수값 누락으로 거부 |
| 프로덕션 `DATABASE_URL='   '` + TLS 강제 | 같음 | 같음 | "sslmode가 없다"로 거부 | 필수값 누락으로 거부 |
| 프로덕션 `DATABASE_URL` 앞뒤 공백 | 같음 | 같음 | 뗀 주소 | 바뀌지 않음 |
| 프로덕션 `REDIS_URL='   '` + 단일 인스턴스 | 공백 떼고 비었나 | 원래 문자열 | 경고는 메모리, 실제는 `'   '` 클라이언트 | null(메모리), 경고와 같음 |
| `REDIS_URL` 앞뒤 공백(프로덕션·개발) | 같음(개발은 검사 없음) | 같음 | 공백 붙은 문자열 | 뗀 주소(붙는 곳은 같음) |
| 개발 `REDIS_URL` `''`·`'   '` | 검사 없음 | 원래 문자열 | `''`·`'   '` | null |
| 개발 `DATABASE_URL` 없음·공백 | 검사 없음 | 개발 주소 | 개발 주소 | 바뀌지 않음 |

내부 동작 변경 세 가지:
- migrate의 프로덕션 DATABASE_URL 누락 메시지가 긴 문장으로 바뀐다(index·revoke와 같다).
- 공백뿐인 REDIS_URL은 메모리 대체로 간다. 프로덕션은 `BFF_SINGLE_INSTANCE=true`일 때만 기동하고, 아니면 지금처럼 REDIS_URL 필수 오류로 거부한다.
  `BFF_REQUIRE_TLS_BACKENDS=true`여도 같다(Redis 없음이므로 Redis TLS 검사를 하지 않는다).
- 앞뒤 공백이 있는 REDIS_URL은 프로덕션·개발 모두 뗀 주소를 쓴다. Bun은 공백이 있어도 같은 주소로 붙으므로(위 실측) 붙는 곳은 바뀌지 않는다.

보안: 오류·경고 메시지에 DATABASE_URL·REDIS_URL 값을 넣지 않는 것은 그대로다(기존 `u:p@`·`pw@` 단언 유지).

범위 밖: 시크릿(`BFF_JWT_SECRET`·`BFF_EMAIL_HASH_SECRET`)의 공백 규칙. 공백을 떼면 키 값이 바뀌어 발급한 토큰·저장된 이메일 해시에 영향이 있으므로 따로 근거를 정해 다룬다(60회차 아키텍처 노트 다음 후보 1).

기각한 대안:
- `assertProductionConfig`의 `!databaseUrl`만 `nonEmpty`로 바꾸기 — 검사와 사용이 여전히 따로 읽어, 한쪽 규칙이 바뀌면 다시 어긋난다. 경고 함수의 재읽기도 남는다.

## 완료 기준

- [x] `config.test.ts`
  - 프로덕션 DATABASE_URL 미설정·빈 값·공백·탭줄바꿈 → 메시지 정확히 일치. TLS 강제 + 공백도 같은 메시지.
  - `loadDatabaseUrl` 같은 네 값 → 같은 메시지.
  - `loadConfig(env).databaseUrl`과 `loadDatabaseUrl(env)`이 같은 값(개발 미설정·공백·앞뒤 공백, 프로덕션 앞뒤 공백).
  - REDIS_URL: 개발 미설정·빈 값·공백·탭줄바꿈 → null, 프로덕션 단일 + 공백 → null이고 경고 `RATE_LIMIT_IN_MEMORY`(TLS 강제여도 같음), 프로덕션 앞뒤 공백 → 뗀 주소이고 경고 없음.
  - 경고 테스트는 모두 `productionConfigWarnings(loadConfig(env))`로.
- [x] `migrate.test.ts` 기대 메시지 2곳을 긴 문장으로. `index.test.ts`·`revoke-user-sessions.test.ts`의 메시지 단언은 바꾸지 않고 통과
- [x] 변이 M1~M8 모두 1개 이상 실패
- [x] typecheck·biome check·lint:deps, `scripts/ci/bff-test-no-skip.sh` 통과

## 대화 기록

> **사용자**: 회차 5개만 더 진행해보자

## 작업 로그

- 2026-12-16: 아키텍처 설계(60회차 PR 1). 개발 설계 동의(main 59179bb와 대조해 서술 일치, 받는 쪽 세 곳이 값이 비었는지만 보는 것 확인).
- 2026-12-16: 구현. 경고 TLS 테스트의 `pw@` 단언은 같은 결과를 두 번 계산하지 않게 한 변수로 묶었다.
  아키텍처 실측 스크립트를 이 구현에 돌려 시제품 출력과 같음을 확인했다(P1~P7, D1~D5).
- 2026-12-16: 검증. 로컬 PostgreSQL 16·redis-server로 `scripts/ci/bff-test-no-skip.sh` 864 pass / 0 skip / 0 fail. typecheck·biome check·lint:deps 통과.
- 2026-12-16: 변이 8개 모두 1개 이상 실패(스크립트는 저장소 밖, config·migrate·index·revoke 테스트 기준). 실패 수는 리뷰 반영 뒤 다시 돌린 값이다.

  | 변이 | 실패 수 | 실패하는 테스트(대표) |
  | --- | --- | --- |
  | M1 main의 config.ts 그대로 | 25 | 프로덕션 공백 DATABASE_URL, REDIS 표, migrate 메시지 |
  | M2 DB만 고치고 REDIS 사용은 `env.REDIS_URL ?? null`(절반 수정) | 6 | REDIS 표 |
  | M3 `env.REDIS_URL?.trim() ?? null`(빈 문자열 남김, 절반 수정) | 6 | 개발 `''`·공백, 프로덕션 빈 REDIS_URL 거부 |
  | M4 `loadDatabaseUrl` 공백 떼기 제거 | 8 | 프로덕션 공백, `loadConfig`·`loadDatabaseUrl` 같은 값 표 |
  | M5 `loadDatabaseUrl`을 검사 뒤(반환 객체)로 | 3 | TLS 강제 + 공백, index·revoke 첫 오류 메시지 |
  | M6 `loadDatabaseUrl` 메시지를 옛 짧은 문장으로 | 13 | 정확 일치 단언, index·revoke·migrate |
  | M7 경고가 `isProduction`을 무시 | 2 | 개발 무경고, index DB 연결 실패 한 줄 |
  | M8 Redis TLS 강제 검사만 env 원문을 다시 읽음(리뷰 변이) | 1 | TLS 강제 + 단일 인스턴스 + 공백 REDIS_URL |

  M5에서 index·revoke가 실패하는 것은 검사 순서 때문이다. 그 테스트 env는 다른 프로덕션 필수값도 없으므로, 누락 검사가 뒤로 가면 다른 오류가 먼저 나온다.
- 2026-12-16: 리뷰 반영(리뷰 세션 session_01QpTpzFEEQ4ZM6rkxza3Jp1, 아키텍처 대조 고칠 것 없음).
  - Redis TLS 강제 검사만 env 원문을 다시 읽게 한 변이(M8)에서 테스트가 전부 통과했다. TLS 강제 + 단일 인스턴스 + 공백 REDIS_URL 행을 더했고, M8에서 이 행이 실패한다.
  - 범주 표의 REDIS_URL 앞뒤 공백 행은 개발도 같으므로 프로덕션·개발로 고쳤다. 내부 동작 변경 목록에 그 변화를 더해 세 가지로 맞췄다.
