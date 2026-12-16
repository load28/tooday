# T191 — 로그용 오류 메시지 변환을 한 곳으로 모은다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-16
- 완료: 2026-12-16

## 배경

`catch`로 잡은 값을 로그 필드 `message` 문자열로 바꾸는 식 `error instanceof Error ? error.message : String(error)`가
운영 코드 8파일 11곳에 따로 쓰여 있었다(main 855fb3c, 테스트 제외).

- `apps/bff/src/app.ts` 95(`unhandled_error`)·169(`sse_slot_backend_error`)·219(`sse_stream_error`)
- `apps/bff/src/modules/auth/session-cutoff-cache.ts` 293(`session_cutoff_cache_write_failed`)·324(`session_cutoff_cache_error`)
- `apps/bff/src/migrate.ts` 20(`migrations_failed`)
- `apps/bff/src/platform/periodic-job.ts` 32(작업마다 지정한 실패 이벤트)
- `apps/bff/src/platform/rate-limit/create.ts` 24(`rate_limit_backend_error`)
- `apps/bff/src/platform/redis-sync-broker.ts` 295(`sync_broker_publish_failed`·`sync_broker_subscribe_failed`)
- `apps/bff/src/platform/redis/heartbeat.ts` 58(`redis_connection_unresponsive`)
- `apps/bff/src/revoke-user-sessions.ts` 44(`revoke_user_sessions_failed`·`revoke_all_sessions_failed`)

규칙을 바꿀 때(예: cause 포함) 11곳을 모두 찾아 고쳐야 했다.

근거:
- TypeScript `strict`에 포함된 `useUnknownInCatchVariables`로 catch 변수는 `unknown`이다(tsconfig.base.json `strict: true`).
  ECMAScript `throw`는 Error가 아닌 값도 던질 수 있어 문자열로 좁히는 규칙이 필요하다.
- 컨벤션: [type-safety.md](../conventions/type-safety.md) "계약을 한 곳에 선언".

## 작업 내용

1. `apps/bff/src/platform/logging.ts`에 `errorMessage(error: unknown): string`을 둔다. 식은 지금과 같다: Error면 `message`,
   아니면 `String(값)`. 이름(TypeError 등)·스택은 넣지 않는다. 로그 출력은 바이트 단위로 같다.
2. 위 11곳을 `errorMessage(error)`로 바꾼다. 다른 필드·순서는 그대로다. `heartbeat.ts`는 그 한 줄과 import 한 줄만 바꾼다(T190이 같은 파일의 다른 부분을 고친다).

바꾸지 않는 비슷한 코드(문자열 변환이 아니라 다른 일이다):
- `platform/redis/script.ts` NOSCRIPT 판별 — 오류 분류.
- `platform/db/migrate.ts` `throw error instanceof Error ? error : new Error(String(error))` — Error로 정규화해 다시 던짐.
- `platform/db/postgres.ts` PG 오류 요약 — code 포함, 이미 Error로 좁힌 뒤.
- `platform/errors.ts` cause 따라가기.
- `app.ts` `unhandled_error`의 `stack: error instanceof Error ? error.stack : undefined` — 다른 정보라 그대로 두고 테스트로 고정한다.
- `platform/config-email-hash.test.ts` — 테스트 코드, 대체값 `''`.

이번 범위 밖(다음 후보 E2): `Object.create(null)`처럼 문자열로 바꿀 수 없는 값에 `errorMessage`가 던지는 것, `cause`를 싣지 않는 것.
지금 동작은 `logging.test.ts`가 고정한다(던짐) — 바꾸면 그 테스트를 바꾼다.

### 사이트마다 `message` 값을 확인하는 테스트

| 사이트 | 테스트(파일 — 이름) |
| --- | --- |
| app.ts `unhandled_error` | app.test.ts — 처리되지 않은 오류 (onError) > 500으로 답하고 경로·오류 message·stack을 남긴다 (새로) |
| app.ts `sse_slot_backend_error` | auth-abuse.test.ts — 합계 상한 저장소가 실패하면 경고를 남기고 이 인스턴스 상한만으로 연결을 받는다 (새로) |
| app.ts `sse_stream_error` | auth-abuse.test.ts — 스트림 내부 에러로 끝나도 카운트가 반환된다 (줄 수만 세던 것에 값 단언 추가) |
| session-cutoff-cache.ts `session_cutoff_cache_write_failed` | session-cutoff-cache.test.ts — 캐시 쓰기가 실패해도 요청은 성공하고, error 로그 뒤 DB 최신 값으로 재시도한다 (값 단언 추가) |
| session-cutoff-cache.ts `session_cutoff_cache_error` | session-cutoff-cache.test.ts — 조회 실패 뒤 1분 안의 채우기 실패는 같은 창이라 건너뛴다 |
| migrate.ts `migrations_failed` | migrate.test.ts — 마이그레이션 진입점 — DB에 닿지 않을 때 (새 파일, 하위 프로세스) |
| periodic-job.ts 실패 이벤트 | periodic-job.test.ts — 실패를 failureEvent로 남기고 다음 실행은 다시 돈다 |
| rate-limit/create.ts `rate_limit_backend_error` | rate-limit/failover.test.ts — throttleBackendErrorLog 두 테스트 |
| redis-sync-broker.ts `logError` | redis-sync-broker.test.ts — 같은 이름이 같은 순간 거듭 실패하면 한 줄만 남기고 원인 메시지를 싣는다 |
| heartbeat.ts `redis_connection_unresponsive` | redis/heartbeat.test.ts — PING이 상한 안에 오지 않으면 … 멈춤을 연결 이름과 함께 남긴다 |
| revoke-user-sessions.ts `failed()` | revoke-user-sessions.test.ts — Redis에 닿지 않을 때 두 테스트 (값 단언 추가) |

- `unhandled_error`: Hono 4.13.23은 `Error` 인스턴스만 `onError`로 넘긴다(`hono/dist/compose.js`의 `err instanceof Error && onError`,
  `hono/dist/hono-base.js`의 `#handleError`도 `err instanceof Error`일 때만 처리기를 부르고, 아니면 다시 던짐).
  그래서 `stack`의 `undefined` 쪽은 앱으로 닿지 않는다. 테스트는 `TypeError`를 던져 `message`에 이름이 없고 `stack`이 던진 값의 `stack`과 같은지 본다.
- `revoke-user-sessions`는 JSON 로그라 예약 키 `message`가 `field_message`로 옮겨진다(`buildLogRecord`, 기존 동작).

## 완료 기준

- [x] `grep -rn "instanceof Error ? error.message : String(error)" apps/bff/src --include=*.ts | grep -v "\.test\.ts"`가 `platform/logging.ts`의
  `errorMessage` 본문 한 줄만 보인다 — T190을 받은 main 머지 커밋 뒤에도 다시 확인
- [x] 사이트 표 11행 모두 테스트
- [x] 변이 M1~M15 모두 1개 이상 실패
- [x] typecheck·biome lint·format·lint:deps, `scripts/ci/bff-test-no-skip.sh` 통과

## 대화 기록

> **사용자**: 회차를 10개 진행해보자

## 작업 로그

- 2026-12-16: 아키텍처 설계(56회차 E1). 개발 설계 동의.
- 2026-12-16: 구현. `errorMessage` 추가, 11곳 교체. helper 테스트(입력 10종, 프로토타입 없는 객체는 던짐 고정), 사이트 테스트 3개 새로(unhandled_error, sse_slot_backend_error,
  마이그레이션 진입점), 4곳에 값 단언 추가(sse_stream_error, cutoff 쓰기 실패, 세션 폐기 도구 두 실패).
- 2026-12-16: 변이 16개 모두 1개 이상 실패(스크립트는 저장소 밖, 관련 테스트 파일 15개·246개 기준, 로컬 PostgreSQL 16·Redis 7.0.15).

  | 변이 | 실패 수 | 실패하는 테스트(대표) |
  | --- | --- | --- |
  | M1 helper가 항상 `String(error)` | 19 | cutoff 캐시 경고·쓰기 실패, 브로커 경고, helper |
  | M2 helper가 객체의 `.message`를 읽음 | 1 | helper — message를 가진 Error 아닌 객체 |
  | M3 helper가 이름을 붙임 | 19 | M1과 같음 |
  | M4 `unhandled_error`만 `String(error)` | 1 | 처리되지 않은 오류 (onError) |
  | M5 `sse_slot_backend_error`만 | 1 | 합계 상한 저장소가 실패하면 |
  | M6 `sse_stream_error`만 | 1 | 스트림 내부 에러로 끝나도 카운트가 반환된다 |
  | M7 cutoff 쓰기 실패만 | 1 | 캐시 쓰기가 실패해도 요청은 성공하고 |
  | M8 cutoff 캐시 경고만 | 2 | 조회 실패 뒤 1분 안의 채우기 실패, 1분이 지나면 다시 남기고 |
  | M9 `migrations_failed`만 | 1 | 마이그레이션 진입점 — DB에 닿지 않을 때 |
  | M10 주기 작업 실패만 | 1 | 실패를 failureEvent로 남기고 |
  | M11 `rate_limit_backend_error`만 | 2 | throttleBackendErrorLog 두 테스트 |
  | M12 브로커 `logError`만 | 1 | 같은 이름이 같은 순간 거듭 실패하면 |
  | M13 heartbeat만 | 3 | startHeartbeat PING 무응답, 브로커 구독 점검 둘 |
  | M14 세션 폐기 도구만 | 2 | Redis에 닿지 않을 때 두 테스트 |
  | M15 `stack`을 helper로 | 1 | 처리되지 않은 오류 (onError) |
  | M15b `stack` 줄 삭제 | 1 | 처리되지 않은 오류 (onError) |
- 2026-12-16: T190(22022f8)을 머지 커밋으로 받았다. 충돌은 index.md 끝 행뿐(번호순으로 T190, T191). `heartbeat.ts`는 자동 병합되어 `errorMessage(error)` 한 줄이 그대로다.
  완료 grep은 `logging.ts`의 `errorMessage` 본문 한 줄만 보인다. M13(heartbeat만 `String(error)`)을 다시 돌려 6개 실패를 확인했다.
  `scripts/ci/bff-test-no-skip.sh`(로컬 PostgreSQL 16·Redis 7.0.15): 782 pass / 0 skip / 0 fail. typecheck·biome 통과.
