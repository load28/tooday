# T181 — 종료 절차를 함수로 옮겨 순서·실패 격리·중복 신호를 테스트로 고정한다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-16
- 완료: 2026-12-16

## 배경

BFF의 정상 종료 절차(T056, T179에서 Redis 닫기 추가)는 `apps/bff/src/index.ts`의 모듈 변수 `shuttingDown`과 함수 `shutdown`으로,
앱 시작점의 지역 값(서버·SSE 레지스트리·주기 작업·브로커·DB 풀·Redis 연결)을 직접 붙잡고 있다(main 32907c4 기준 155~178행, JSDoc 포함).
그래서 단계 순서, 브로커·DB 닫기 하나가 실패해도 나머지를 닫는 것, 신호가 두 번 와도 한 번만 도는 것,
시간 초과 때 남은 연결을 강제로 닫는 것을 어떤 테스트도 확인하지 않는다(50회차 아키텍처 후보 H, 51회차 설계).

## 작업 내용

1. 새 `apps/bff/src/platform/shutdown.ts`: `createShutdown(deps)`가 신호 이름을 받는 종료 함수를 돌려준다.
   의존(`logger`, `readiness.markDraining`, `server.stop`, `sseConnections.closeAll`, 순서대로 부르는 `stopJobs`,
   함께 닫고 모두 끝날 때까지 기다리는 `closeConnections`, 그 뒤에 부르는 `closeRedis`, `drainDelayMs`, `timeoutMs`, `sleep`, `exit`)를 인자로 받는다.
   본문은 `index.ts`의 `shutdown` 본문을 그대로 옮겼고, 시작 플래그는 모듈 변수에서 이 함수의 클로저로 옮겼다. 설명 JSDoc도 함께 옮겼다.
2. `apps/bff/src/index.ts`: 지금 값으로 `createShutdown`을 배선한다.
   `stopJobs: [stopTombstoneSweep, stopRefreshTokenSweep]`, `closeConnections: [closeSyncBroker, () => db.destroy()]`,
   `closeRedis: () => redisConnections.closeAll()`, `sleep: Bun.sleep`, `exit: (code) => process.exit(code)`, 지연·상한은 runtime 값.
   `process.on('SIGTERM' | 'SIGINT', …)` 등록은 그대로 `index.ts`에 남긴다.
3. 새 `apps/bff/src/platform/shutdown.test.ts`: 호출을 기록하는 가짜 의존과, 테스트가 직접 푸는 가짜 `sleep`·`server.stop`·닫기로 고정한다. 실제 타이머는 쓰지 않는다.

바뀌지 않는 것: 단계 순서와 조건, 로그 이벤트 이름과 필드(`shutdown_started{signal, drainDelayMs}`,
`shutdown_completed{signal, sseClosed, forced}`), 종료 코드 0, 신호 등록.
동기 단계(`sseConnections.closeAll`·`stopJobs`·`closeRedis`)가 던지면 뒤 단계를 건너뛰고 종료 함수가 거절되는 지금 동작도 그대로 두고,
테스트로 고정한다(고치는 일은 아키텍처 다음 후보 J).

기각한 안:
- 단계를 함수 배열 하나로 일반화: 단계마다 기다리는 방식(순서대로 동기, 함께 allSettled, 경주)이 달라 읽는 사람이 순서를 다시 조립해야 한다.

## 완료 기준

- [x] 순서: 시작 로그 → 드레인 표시 → 드레인 지연 → 새 연결 멈춤 → SSE 닫기 → 시간 상한 경주 → 작업 정지(순서대로) → 브로커·DB 닫기 → Redis 닫기 → 완료 로그 → exit(0)
- [x] 드레인 지연이 끝나기 전에는 서버를 멈추지 않고, 지연이 0이면 기다리지 않는다
- [x] 브로커·DB는 함께 닫기 시작하고, Redis 연결은 둘 다 끝난 뒤에 닫는다
- [x] 브로커 또는 DB 닫기가 실패해도 나머지를 닫고 exit(0)
- [x] 시간 안에 끝나지 않으면 `server.stop(true)`가 끝난 뒤 작업을 멈추고 `forced: true`, 끝나면 강제로 닫지 않는다
- [x] 신호가 두 번 와도 한 번만 돈다(첫 신호 이름으로 로그)
- [x] 동기 단계(SSE 닫기·첫 작업 정지·Redis 닫기)가 던지면 뒤 단계를 건너뛰고 거절한다(지금 동작)
- [x] 개발 변이 12개와 리뷰 변이 13개가 모두 멈춤 없이 실패한다
- [x] PR CI 통과(typecheck·biome·lint:deps·bff 전체 테스트)

## 대화 기록

> **사용자**: 회차를 10개 진행해보자

## 작업 로그

- 2026-12-16: 아키텍처 설계(51회차).
- 2026-12-16: 구현. `bun test src/platform/shutdown.test.ts` 11 pass / 0 fail(3회 반복, 실제 타이머 없음).
  변이 12개(괄호는 실패 수): Redis를 브로커·DB 앞에서 닫음(4), allSettled→all(2), 시작 플래그 제거(1), 시간 초과 분기 제거(1),
  SSE를 서버 정지 앞으로(3), 드레인 조건 제거(1), 드레인 지연을 기다리지 않음(1), forced 항상 false(1), 작업 정지 역순(2),
  첫 연결만 닫음(4), exit 누락(5), markDraining 누락(4).
  이 세션 컨테이너에는 의존 패키지가 설치되어 있지 않아 typecheck·biome·lint:deps·bff 전체 테스트는 PR CI로 확인한다.
- 2026-12-16: 리뷰 반영(PR #192 리뷰 코멘트). 리뷰 초안 테스트를 받아 강제 정지 게이트(강제 정지가 끝나기 전 작업 정지 없음)와
  브로커·DB를 함께 닫기 시작하는 테스트를 넣었다. 동기 단계 거절은 `rejects.toThrow()` 대신 결과 값으로 확인해,
  끝나지 않는 변이에서도 실행이 멈추지 않고 테스트 시간 초과로 실패한다. Redis 닫기가 던지는 경우를 넣고,
  세 경우 모두 마지막 기록이 던진 단계인지로 뒤 단계 건너뜀을 확인한다.
  `bun test src/platform/shutdown.test.ts` 14 pass / 0 fail(3회 반복). `--timeout 2000`으로 개발 변이 12개, 리뷰 변이 13개,
  Redis 닫기 예외를 삼키는 변이 1개가 모두 멈춤 없이 실패했다(경주에서 정상 정지를 뺀 변이는 11 fail).
  main(T180) 머지 커밋을 받았고 충돌은 index.md 행 순서 하나였다.
