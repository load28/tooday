# T188 — 손으로 만든 1분 1회 경고 나머지 세 곳을 공용 도구로 옮긴다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-16
- 완료: 2026-12-16

## 배경

T186이 `platform/log-throttle.ts`의 `createThrottledWarn`(이름별 1분 1줄, 건너뛴 수는 다음 줄의 `suppressed`, 첫 호출은 바로 찍음)을 만들고
동기화 브로커를 옮겼다. 같은 규칙을 손으로 짠 곳이 세 군데 남았다.

- `platform/rate-limit/create.ts` `throttleBackendErrorLog` — `rate_limit_backend_error`
- `modules/auth/session-cutoff-cache.ts` `CachedSessionCutoffUserStore.logCacheError` — `session_cutoff_cache_error`
- `index.ts`의 `onRejected` 콜백 — `password_hash_busy` (`rejected` 필드)

지금 셋 다 버그는 없지만, 브로커가 공유 창으로 원인 로그를 가렸던 것(T186)처럼 같은 규칙을 다시 손으로 짜면 같은 종류의 실수가 다시 들어올 수 있다.
`password_hash_busy`는 진입점 안에 있어 테스트가 닿지 않았고, 필드도 다른 경고와 달리 `rejected`(건너뛴 수 + 1)였다.

근거: 55회차 아키텍처 설계(T188 절). 별도 표준 문서는 없고 근거는 코드 사실이다. modules → platform 의존은 README 의존 방향이 허용한다.

## 작업 내용

1. `rate-limit/create.ts`: `throttleBackendErrorLog`가 도구 하나를 만들어 `rate_limit_backend_error`를 넘긴다. 이름·시그니처 `(error, mode) => void`는 그대로,
   `intervalMs` 인자와 `BACKEND_ERROR_LOG_INTERVAL_MS`는 지우고 `now`는 테스트용으로 남긴다. `createRateLimiters`는 지금처럼 하나를 만들어 memory·open이 같이 쓴다
   (원인이 같은 Redis). `createRateLimiters`의 `redis` 타입을 실제로 쓰는 `Pick<RedisClient, 'send'> | null`로 좁혔다 — `RedisRateLimiter`가 받는 타입과 같고,
   테스트가 실패하는 대역을 형 변환 없이 넣을 수 있다.
2. `session-cutoff-cache.ts`: `lastErrorLogAt`·`suppressedErrors`·`CACHE_ERROR_LOG_INTERVAL_MS`를 지우고, 생성자에서 만든 도구를 `logCacheError`가 부른다.
   read·fill은 이름 하나라 창을 같이 쓴다(지금과 같음). 생성자 옵션에 `now`를 더하지 않고 테스트는 `setSystemTime`을 쓴다.
3. `password.ts`: `onRejected?` 옵션을 지우고 `logger: Pick<Logger, 'warn'>`를 **필수**로 받는다. 해시기 안에서 도구로 `password_hash_busy {reason}`를 남긴 뒤
   SERVER_BUSY를 던진다. 필수인 이유: 진입점(index.ts)은 단위 테스트가 없어, 로거를 빼먹으면 타입 검사가 잡게 한다(type-safety 컨벤션).
   queue_full·wait_timeout은 이름 하나로 창을 같이 쓴다(지금과 같음, 원인이 같은 포화).
4. `index.ts`: `PASSWORD_HASH_BUSY_LOG_INTERVAL_MS`·`passwordHashRejected`·`passwordHashBusyLoggedAt`·`onRejected`를 지우고 `logger`를 넘긴다.
5. `resource-protection.test.ts`: 해시기 3곳에 `silentLogger`(platform/testing)를 넘기고, 앱 로거도 같은 상수로 바꿨다.

운영 문서는 바꾸지 않는다: `password_hash_busy`·`rejected`를 설명한 문서가 없고(grep), incident-response의 `session_cutoff_cache_error` "분당 1회로 제한"은 그대로 참이며,
`rate_limit_backend_error`는 경보 목록에 이름만 있다.

### 상태 × 사건 × 남는 로그

| 곳 | 사건 | T188 전 | T188 뒤 |
| --- | --- | --- | --- |
| 레이트 리밋 | 1분 안 여러 번 실패(open·memory 섞임) | 첫 실패 1줄 `{fallback, suppressed:0, message}` | 같음(필드 순서만 다름) |
| 레이트 리밋 | 1분 지나 다시 실패 | `suppressed`=사이 건너뛴 수 | 같음 |
| 세션 cutoff | read 실패 뒤 1분 안 fill 실패 | read 1줄, fill은 건너뜀 | 같음 |
| 세션 cutoff | 1분 지나 다시 실패 | 그 호출의 op, `suppressed`=건너뛴 수 | 같음 |
| 해시 포화 | 1분 안 거절 N번(reason 섞임) | 첫 거절 1줄 `{reason, rejected:1}` | 첫 거절 1줄 `{reason, suppressed:0}` |
| 해시 포화 | 1분 지나 다시 거절 | `rejected`=건너뛴 수+1 | `suppressed`=건너뛴 수 (의도한 유일한 변경) |

경계는 셋 다 `<`, 창 기준은 찍은 시각이다(전과 같음).

## 완료 기준

- [x] 손으로 만든 1분 창 코드가 `apps/bff/src`에 남지 않는다
- [x] 테스트 8개(레이트 리밋 2, 세션 cutoff 3, 해시기 3)가 이벤트 이름과 필드를 값으로 고정한다
- [x] 변이 12개가 모두 실패한다(M12는 타입 검사)
- [x] typecheck·biome·lint:deps·bff 전체 테스트(실제 PostgreSQL·Redis)

## 대화 기록

> **사용자**: 회차를 10개 진행해보자

## 작업 로그

- 2026-12-16: 아키텍처 설계(55회차). 개발 설계 동의.
- 2026-12-16: 구현. 테스트:
  1. 레이트 리밋 기존 테스트가 이벤트 이름 `rate_limit_backend_error`와 필드 `{fallback, message, suppressed}`를 `toEqual`로 단언(전에는 이름을 버렸다).
  2. 레이트 리밋: `createRateLimiters`에 `send`가 늘 거절하는 대역을 넣고 memory·open이 1분 안에 각각 실패하면 1줄(창 공유).
  3. 세션 cutoff: read 실패 뒤 같은 호출의 fill 실패 → 전체 로그가 read 1줄(창 공유).
  4. 세션 cutoff: `setSystemTime`으로 0초에 read 실패 3번, 60초에 1번 → 둘째 줄 `suppressed: 2`.
  5. 세션 cutoff: 59.999초에는 둘째 줄 없음.
  6. 해시기 기존 포화 테스트: 거절 3번 → `password_hash_busy {reason:'queue_full', suppressed:0}` 1줄(SERVER_BUSY 3번은 그대로).
  7. 해시기: 60초 뒤 거절 1번 → 둘째 줄 `{reason:'queue_full', suppressed:2}`(`rejected` 없음).
  8. 해시기: wait_timeout(maxWaitMs 20) 거절 뒤 1분 안 queue_full 거절 → `{reason:'wait_timeout', suppressed:0}` 1줄(이유 값·wait_timeout 기록·reason 사이 창 공유). 리뷰 반영으로 순서를 바꿨다(아래).
  끝나지 않는 promise는 기다리지 않고, 거절은 `rejectionOf`로 값 비교한다.
- 2026-12-16: 완료 확인 grep — `grep -rn "LoggedAt\|lastErrorLogAt\|suppressedErrors\|_LOG_INTERVAL_MS" apps/bff/src` 출력 없음(빈 줄).
- 2026-12-16: 변이 12개를 직접 넣어 확인했다(스크립트는 저장소 밖). 모두 1개 이상 실패.

  | 변이 | 실패하는 테스트 |
  | --- | --- |
  | M1 레이트 리밋 이벤트 이름 오타 | 1, 2 |
  | M2 `throttleBackendErrorLog`가 호출마다 도구를 새로 만듦 | 1, 2 |
  | M3 `fallback` 필드 빠짐 | 1, 2 |
  | M4 `createRateLimiters`가 open에 따로 만든 로거를 넘김 | 2 |
  | M5 세션 cutoff가 op마다 다른 이름 | 3, 기존 조회 실패·채우기 실패·타임아웃 폴백 테스트 |
  | M6 세션 cutoff가 호출마다 도구를 새로 만듦 | 기존 "1분에 한 번", 3, 4, 5 |
  | M7 세션 cutoff `op` 고정('read') | 기존 "응답 뒤에 실패한 캐시 채우기" |
  | M8 해시기가 경고를 안 남김 | 6, 7, 8 |
  | M9 해시기가 거절마다 도구를 새로 만듦 | 6, 7, 8 |
  | M10 이벤트 이름을 `password_hash_busy_${reason}`로 바꿈(이름 단언에서 잡힘, 창 분리 자체는 아래 X1) | 6, 7, 8 |
  | M11 `rejected` 필드를 같이 남김 | 6, 7, 8 |
  | M12 index.ts가 `logger`를 안 넘김 | 테스트가 아니라 typecheck: `src/index.ts(56,52): error TS2345: Argument of type '{ concurrency: number; queueLimit: number; }' is not assignable to parameter of type 'BoundedPasswordHasherOptions'.` |

  짝 분리 변이(절반만 고친 경우): 세 곳은 모듈이 달라 같은 도구 인스턴스를 공유할 경로가 없어 해당 없다. 같은 곳 안의 절반 수정(open만 따로 = M4,
  fill만 다른 이름 = M5, 이름은 그대로 두고 reason마다 창 분리 = X1)은 위 표에 있다. 동치로 남은 변이 없음.
- 2026-12-16: typecheck·biome·lint:deps 통과. bff 전체 테스트(로컬 PostgreSQL 16·Redis 7.0.15, 데이터 디렉토리 /tmp): 754 pass / 0 fail.
- 2026-12-16: 리뷰 반영(PR #200 리뷰 코멘트). 리뷰가 넣은 추가 변이 중 X2·X3이 모든 테스트를 통과했다. 경고 줄이 모두 queue_full 거절에서 나와
  wait_timeout 거절이 로그에 어떻게 남는지 고정한 테스트가 없었기 때문이다 → 테스트 8을 wait_timeout이 먼저 나고 1분 안에 queue_full이 뒤따르는 순서로 바꿨다.
  해시기 변이를 다시 넣어 확인했다(스크립트는 저장소 밖).

  | 변이 | 실패하는 테스트 |
  | --- | --- |
  | X1 해시기가 reason마다 도구를 따로 씀(이벤트 이름 그대로) | 8 |
  | X2 해시기가 `reason`을 `'queue_full'`로 고정 | 8 (바꾸기 전에는 살아남음) |
  | X3 `wait_timeout` 거절은 경고를 남기지 않음 | 8 (바꾸기 전에는 살아남음) |

  M8~M11도 다시 넣어 6·7·8이 모두 실패함을 확인했다. 리뷰가 넣은 X4~X6(레이트 리밋 `now` 미전달, 세션 cutoff op별 도구, `message` 빠짐)은 기존 테스트가 잡았다.
