# T116 — 리프레시 토큰 만료 판정을 한 곳으로

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-12
- 완료: 2026-12-12

## 배경

리프레시 토큰이 만료됐는지 고르는 식 `expiresAt <= now || absoluteExpiresAt <= now`가 세 곳에 한 벌씩 있다.

- `apps/bff/src/modules/auth/adapters/memory.ts:141` — `InMemoryRefreshTokenStore.rotate`가 만료 토큰을 지우고 null을 돌려줄 때
- `apps/bff/src/modules/auth/adapters/memory.ts:176` — `InMemoryRefreshTokenStore.deleteExpired`가 청소할 토큰을 고를 때
- `apps/bff/src/modules/auth/adapters/sql.ts:172` — `SqlRefreshTokenStore.rotate`가 잠금 안에서 읽은 행을 볼 때(`getTime()`으로 ms)

이 식은 `ports.ts`의 `RefreshTokenStore` 계약("없거나 idle/absolute 만료면 null", "만료(idle/absolute) 토큰 청소")을 지키는 규칙이다.
세 벌이라 한쪽만 고치면(예: 경계를 `<`로) 회전과 청소, SQL과 메모리 저장소가 같은 토큰을 다르게 본다.
새 세션 토큰과 회전 토큰 만들기는 T113·T114에서 이미 `modules/auth/refresh-token.ts`로 모였다.

또 기존 테스트는 청소의 absolute 쪽을 보지 않는다. 설계에서 메모리 `deleteExpired`의 판정을 `record.expiresAt <= now`만 남겨도
auth 테스트가 모두 통과했다(SQL `deleteExpired`의 where에서 absolute 조건을 빼도 같다). 경계(`<=`)도 어느 테스트도 고정하지 않는다.

## 작업 내용

- `modules/auth/refresh-token.ts`의 `rotatedRefreshToken` 아래에 함수를 둔다.
  `isRefreshTokenExpired(token: Pick<RefreshToken, 'expiresAt' | 'absoluteExpiresAt'>, now: number): boolean`.
  본문은 지금 세 곳의 식 그대로 `token.expiresAt <= now || token.absoluteExpiresAt <= now`다.
- 메모리 `rotate`는 `isRefreshTokenExpired(current, now)`, 메모리 `deleteExpired`는 `isRefreshTokenExpired(record, now)`로 판정한다.
- SQL `rotate`는 잠금 안에서 읽은 행의 두 만료 시각을 `getTime()`으로 ms로 바꿔 넘긴다.
- 두 어댑터의 refresh-token import에 `isRefreshTokenExpired`를 더한다.
- `modules/auth/refresh-token.test.ts`를 새로 두고 순수 함수의 경계를 고정한다: 두 시각 모두 뒤면 살아 있음,
  idle 시각에 이르면(같은 ms 포함) 만료, idle이 남아도 absolute 시각에 이르면(같은 ms 포함) 만료.
- `adapters.test.ts`의 두 구현 공통 계약에 테스트 하나를 더한다: "deleteExpired는 idle이 남아도 absolute가 지난 토큰을 청소한다".

건드리지 않는 것:

- SQL `deleteExpired`의 where 절(`expires_at <= now OR absolute_expires_at <= now`). DB가 행을 고르는 쿼리라 JS 함수로 대신할 수 없다.
  같은 규칙은 위 계약 테스트가 SQL·메모리 둘 다에서 확인한다.
- Redis 저장소(`adapters/redis.ts`). 만료를 키 TTL과 Lua 스크립트(`absolute <= now`)로 표현하는 다른 구조다.
- `isSessionLive`의 `absoluteExpiresAt > now`. 토큰이 아니라 세션 라이브니스라 idle을 보지 않는 다른 규칙이다.

바뀌지 않는 것:

- 판정 결과가 같다. `now`는 전과 같이 각 메서드에서 한 번 읽은 값을 쓴다.
- 만료 토큰을 지우는 시점과 반환값(`rotate`는 null, `deleteExpired`는 지운 개수)이 같다.
- 의존 방향은 `adapters → modules/auth`라 `lint:deps` 규칙 안이다.

근거:

- 저장소 계약 `apps/bff/src/modules/auth/ports.ts`의 `RefreshTokenStore.rotate`·`deleteExpired` 설명과 `RefreshToken.expiresAt`·`absoluteExpiresAt` 필드 설명.
  새 함수는 그 계약의 "idle/absolute 만료"를 그대로 옮긴다.

## 완료 기준

- [x] 리프레시 토큰 만료 판정 식이 `refresh-token.ts`에 한 번만 있다
- [x] 새 계약 테스트가 main 코드에서도 통과하고, 메모리·SQL `deleteExpired`의 absolute 조건을 빼면 실패한다
- [x] 새 단위 테스트가 경계(`<=`)를 고정한다
- [x] CI의 bff typecheck, `biome check`, `lint:deps`, bff 전체 테스트 통과

## 대화 기록

> **사용자**: 그래 그럼 하던 작업을 계속하자 내가 크레딧 다 소진되면 너한테 멈추라고 할게
>
> **Claude**: 네, 18회차부터 다시 시작할게요. 멈추라고 하실 때까지 회차를 이어갈게요.

## 작업 로그

- 2026-12-12: 세 곳의 리프레시 토큰 만료 판정을 `isRefreshTokenExpired`로 옮기고, 경계 단위 테스트와 absolute 만료 청소 계약 테스트를 더했다.
  검증: bff tsc, `biome check`, `lint:deps` 통과. 로컬 PostgreSQL 16 임시 클러스터와 Redis로 bff 전체 테스트를 돌렸다(실패 0).
