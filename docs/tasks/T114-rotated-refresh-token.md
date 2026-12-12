# T114 — 회전한 리프레시 토큰 만들기를 한 곳으로

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-12
- 완료: 2026-12-12

## 배경

`apps/bff/src/modules/auth/adapters/sql.ts:178`의 `SqlRefreshTokenStore.rotate`와 `adapters/memory.ts:148`의 `InMemoryRefreshTokenStore.rotate`가
회전한 새 토큰 객체를 한 벌씩 만든다. 원문 토큰을 새로 만들고, 사용자·세션 id를 이어받고, idle 만료를 `Math.min(now + idleTtlMs, absoluteExpiresAt)`로
다시 정하고, 절대 만료와 세션 최초 발급 시각은 그대로 둔다. 다른 것은 옛 토큰을 어디서 읽어 오는지(SQL 행 / 메모리 레코드)뿐이다.

이 계산은 `ports.ts`의 `RefreshToken` 계약("idle은 회전할 때마다 now+idle로 다시 연장", "absolute는 회전해도 안 늘어난다", "sessionCreatedAt은 회전해도 유지")을
지키는 규칙이다. 두 벌이라 한쪽만 고치면 SQL과 메모리 저장소의 세션 수명이 어긋난다. 새 세션 토큰 만들기는 T113에서 이미
`modules/auth/refresh-token.ts`의 `newSessionRefreshToken` 한 곳으로 모였다.

또 기존 테스트는 absolute 상한 안에서의 idle 슬라이딩을 확인하지 않는다. 설계에서 두 `rotate`의 idle 만료를 `now + idleTtlMs + 1`로 바꿔도
auth 테스트가 모두 통과했다(상한에 걸리는 경우만 `회전은 idle을 슬라이딩하되 absolute 하드캡을 넘지 않는다`가 본다).

## 작업 내용

- `modules/auth/refresh-token.ts`의 `newSessionRefreshToken` 아래에 함수를 둔다.
  `rotatedRefreshToken({ previous, now, idleTtlMs }): RefreshToken`.
  `previous`는 `Pick<RefreshToken, 'userId' | 'sessionId' | 'absoluteExpiresAt' | 'sessionCreatedAt'>`이고, 본문은 지금 `rotate`가 만드는 객체 그대로다.
- 메모리 `rotate`는 `const next = rotatedRefreshToken({ previous: current, now, idleTtlMs: this.idleTtlMs });`로 만든다.
- SQL `rotate`는 잠금 안에서 읽은 행을 `previous`로 넘긴다(`absolute_expires_at`·`session_created_at`은 `getTime()`으로 ms).
- 두 어댑터의 refresh-token import에서 더 쓰지 않는 `generateRefreshToken`을 빼고 `rotatedRefreshToken`을 더한다.
- `adapters.test.ts`의 두 구현 공통 계약에 테스트 하나를 더한다: "회전은 absolute 상한 안이면 idle 만료를 회전 시각부터 다시 센다".
- Redis 저장소(`adapters/redis.ts`)는 건드리지 않는다. Redis는 회전을 Lua 스크립트 안에서 하고 idle을 키 TTL(PX, 하한 1ms)로 표현하는 다른 구조라
  이 함수와 같은 계산이 아니다.

바뀌지 않는 것:

- 회전 토큰의 여섯 필드 값과 계산이 같다. `now`는 전과 같이 `rotate`에서 한 번 읽은 값을 쓴다.
- 새 원문 토큰을 만드는 시점이 같다. SQL은 잠금·만료 검사 뒤, supersede UPDATE 전이다. 메모리는 옛 토큰 supersede 마킹 뒤다.
- SQL의 잠금, supersede 가드, 삽입 순서와 메모리의 저장 방식은 그대로다.
- 의존 방향은 `adapters → modules/auth`라 `lint:deps` 규칙 안이다.

근거:

- 저장소 계약 `apps/bff/src/modules/auth/ports.ts`의 `RefreshToken` 필드 설명과 `RefreshTokenStore.rotate`("idle 슬라이딩, absolute 유지"). 새 함수는 그 계약을 그대로 옮긴다.
- 외부 API 사용은 바뀌지 않는다(`crypto.getRandomValues`, `Math.min`, `Date.getTime` 호출 그대로).

## 완료 기준

- [x] 회전한 리프레시 토큰을 만드는 객체가 `refresh-token.ts`에 한 번만 있다
- [x] 새 테스트가 main 코드에서도 통과하고, 회전의 idle 계산을 바꾸면 두 구현 모두 실패한다
- [x] CI의 bff typecheck, `biome check`, `lint:deps`, bff 전체 테스트 통과

## 대화 기록

> **사용자**: 그래 그럼 하던 작업을 계속하자 내가 크레딧 다 소진되면 너한테 멈추라고 할게
>
> **Claude**: 네, 18회차부터 다시 시작할게요. 멈추라고 하실 때까지 회차를 이어갈게요.

## 작업 로그

- 2026-12-12: 두 저장소의 `rotate`가 만들던 토큰 객체를 `rotatedRefreshToken`으로 옮기고, absolute 상한 안의 idle 슬라이딩 계약 테스트를 더했다.
  검증: bff tsc, `biome check`, `lint:deps` 통과. 로컬 PostgreSQL 16 임시 클러스터와 Redis로 bff 전체 테스트를 돌렸다(실패 0).
