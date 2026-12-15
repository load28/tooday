# T179 — 앱이 연 Redis 연결은 종료 때 연 쪽이 닫는다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-16
- 완료: 2026-12-16

## 배경

48회차 교훈 "연 쪽이 닫는다"(T174: 팩토리는 연결을 받기만 하고 명령이 닫는다)가 앱 시작점에는 맞지 않는 곳이 세 군데 있다(50회차 아키텍처).

- `apps/bff/src/index.ts`가 세션 cutoff 캐시·리프레시 저장소·SSE 슬롯용 Redis 명령 연결 3개를 `createRedisClient`로 열고, `shutdown`에서 닫지 않는다.
- `apps/bff/src/platform/rate-limit/create.ts`의 `createRateLimiters`가 URL을 받아 안에서 연결을 연다. 호출자가 그 연결을 닫을 수 없다(T174가 고친 팩토리와 같은 모양).
- `apps/bff/src/platform/redis-sync-broker.ts`의 `createSyncBroker`가 돌려주는 `close()`는 "연결을 닫는다"고 적혀 있지만 구독 연결만 닫고, 자기가 연 발행 연결은 남긴다.

지금 앱은 `shutdown` 끝의 `process.exit(0)`이 소켓을 끊으므로 운영 영향은 없다.
문제는 수명 소유가 코드에 드러나지 않는 것과, exit 없이 끝나는 경로에서 닿지 않는 Redis가 프로세스를 붙잡는 것이다.
아키텍처 실측(Bun 1.4.4): 닿지 않는 Redis에 무제한 재연결 `RedisClient`를 열고 닫지 않으면 6초 안에 끝나지 않고, 닫으면 0.2초에 끝난다.
`createSyncBroker`(닿지 않는 Redis) → `notify` → `close()`는 지금 15초 안에 끝나지 않고, 발행 연결도 닫으면 5.05초(구독 시도 5초 포기 뒤)에 끝난다.

## 작업 내용

1. `platform/redis/client.ts`: `createRedisConnections(url)`이 `{ open, closeAll }`을 돌려준다.
   `open()`은 `createRedisClient`로 명령 연결을 하나 열어 기록하고, URL이 없으면 `null`을 돌려준다(받는 쪽이 인메모리로 대체한다).
   `closeAll()`은 기록한 연결을 `splice(0)`으로 꺼내 모두 닫는다. 두 번 불려도 이미 꺼낸 연결을 다시 닫지 않는다.
2. `platform/rate-limit/create.ts`: `createRateLimiters`가 `redisUrl` 대신 `redis: RedisClient | null`을 받는다(T174 팩토리와 같은 계약). 연결은 만든 쪽이 닫는다.
3. `platform/redis-sync-broker.ts`: `createSyncBroker`가 발행 연결을 변수로 들고, `close()`에서 브로커(구독 연결)를 닫은 뒤 `finally`로 발행 연결도 닫는다.
   구독 연결은 재시도 설정이 다른 전용 연결이라 앱 시작점의 묶음이 아니라 브로커 묶음이 계속 소유한다.
4. `index.ts`: 명령 연결 3개와 레이트 리미터 연결을 `createRedisConnections`로 열고, `shutdown`에서 브로커·DB 풀을 닫은 뒤 `closeAll()`한다.
5. `platform/testing.ts`: `exitCodeWithin(script, ms)` — 스크립트를 bff 패키지에서 자식 프로세스로 돌려 ms 안에 스스로 끝나면 종료 코드를, 못 끝나면 `null`을 돌려준다.

기각한 안:
- 명령 연결을 하나로 합치기: 연결마다 쓰임이 다르고(대기열·장애 영향이 섞인다) 이 태스크의 목적(수명 소유)과 다르다.
- 발행 연결도 앱 시작점 묶음에서 받기: 브로커가 구독 연결을 이미 소유하므로, 두 연결의 수명을 한 묶음(`close`)에 두는 편이 읽기 쉽다.

바뀌지 않는 것: 연결 설정(무제한 재연결, 명령 응답 상한), 레이트 리밋·세션 캐시·리프레시 저장소·SSE 슬롯 동작, REDIS_URL이 없을 때의 인메모리 대체, 종료 순서의 나머지.
종료 중 해제되지 않은 SSE 슬롯은 지금처럼 임대 TTL 60초로 회수된다(Pod가 죽을 때와 같은 경로).

## 완료 기준

- [x] `closeAll`이 연 연결을 모두 닫는다(실제 Redis, `connected` false)
- [x] 닿지 않는 Redis에서 `closeAll` 뒤 자식 프로세스가 스스로 종료 코드 0으로 끝난다
- [x] 닿지 않는 Redis에서 브로커 `notify` 뒤 `close`하면 자식 프로세스가 스스로 종료 코드 0으로 끝난다
- [x] 레이트 리미터가 받은 연결로 센다
- [x] 변이 6개가 모두 실패한다: closeAll 무동작, 첫 연결만 닫음, open이 기록 안 함, 브로커가 발행 연결 안 닫음, 브로커가 구독 연결 안 닫음, 리미터가 받은 연결 무시
- [x] bff 전체 테스트(PG+Redis), typecheck, biome, lint:deps 통과
- [ ] PR CI 통과

## 대화 기록

> **사용자**: 회차를 10개 진행해보자

## 작업 로그

- 2026-12-16: 아키텍처 설계(50회차)와 실측.
- 2026-12-16: 구현. 설계 초안에 브로커 `close`의 `finally`(구독 쪽 정리가 던져도 발행 연결을 닫음)를 보탰다.
  새 테스트 3개 파일 25 pass / 0 fail(3회 반복). 변이 6개(`bun test` 세 파일): closeAll 무동작 2 fail, 첫 연결만 2 fail, open 기록 안 함 2 fail,
  발행 연결 안 닫음 1 fail, 구독 연결 안 닫음 1 fail, 리미터 연결 무시 1 fail.
  bff 전체 677 pass / 0 fail(PG 16 + Redis), `tsc --noEmit`·biome·lint:deps 통과.
