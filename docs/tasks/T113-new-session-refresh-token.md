# T113 — 새 세션의 리프레시 토큰 만들기를 한 곳으로

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-11
- 완료: 2026-12-11

## 배경

`apps/bff/src/modules/auth/adapters/sql.ts`의 `SqlRefreshTokenStore.issue`와 `adapters/memory.ts`의 `InMemoryRefreshTokenStore.issue`가
같은 객체를 한 벌씩 만든다. 원문 토큰을 만들고, 새 세션 id를 붙이고, 발급 시각 `now`에서 idle 만료(`now + idleTtlMs`),
절대 만료(`now + absoluteTtlMs`), 세션 최초 발급 시각(`now`)을 정한다. 다른 것은 만든 뒤 저장하는 방법뿐이다.

이 계산은 `ports.ts`의 `RefreshToken` 계약("로그인 시 박히고 회전해도 안 늘어난다" 등)을 지키는 규칙이다. 두 벌이라 한쪽만 고치면
SQL과 메모리 저장소의 세션 수명이 어긋난다. 토큰 원문 생성(`generateRefreshToken`)은 이미 `modules/auth/refresh-token.ts` 한 곳에 있다.

또 기존 테스트는 발급 값을 직접 확인하지 않는다. 설계에서 `sessionCreatedAt`을 `0`으로, `expiresAt`을 `now + idleTtlMs + 1`로 바꿔도
bff 테스트가 모두 통과했다.

## 작업 내용

- `modules/auth/refresh-token.ts`의 `generateRefreshToken` 아래에 함수를 둔다.
  `newSessionRefreshToken({ userId, now, idleTtlMs, absoluteTtlMs }): RefreshToken`.
  본문은 지금 `issue`가 만드는 객체 그대로다. 이 파일에 `RefreshToken` 타입(`#bff/modules/auth/ports`)과 `newId`(`#bff/platform/ids`) import를 더한다.
- 두 `issue`는 `const token = newSessionRefreshToken({ userId, now: Date.now(), idleTtlMs: this.idleTtlMs, absoluteTtlMs: this.absoluteTtlMs });`로
  토큰을 만들고, 저장과 반환은 지금 그대로 둔다. 두 어댑터의 refresh-token import에 `newSessionRefreshToken`을 더한다.
- `adapters.test.ts`의 두 구현 공통 계약에 테스트 하나를 더한다: "발급한 토큰은 발급 시각부터 idle·absolute 만료를 센다".
- Redis 저장소(`adapters/redis.ts`)는 건드리지 않는다. Redis는 idle을 absolute 남은 시간으로 캡해 키 TTL과 함께 쓰는 다른 구조(`write`)라
  이 함수와 같은 계산이 아니다.

바뀌지 않는 것:

- 발급 토큰의 여섯 필드 값과 계산이 같다. `Date.now()`는 전과 같이 `issue`에서 한 번 읽는다.
- SQL 저장소는 전과 같이 만든 객체를 `toRow`로 한 번 삽입하고 그 객체를 돌려준다. 메모리 저장소는 `supersededAt: null`을 붙여 한 번 넣는다.
- 회전(`rotate`)의 새 토큰 만들기는 이번 범위가 아니다.
- 의존 방향은 `adapters → modules/auth`, `modules → platform`이라 `lint:deps` 규칙 안이다.

근거:

- 저장소 계약 `apps/bff/src/modules/auth/ports.ts`의 `RefreshToken` 필드 설명과 `RefreshTokenStore.issue`. 새 함수는 그 계약을 그대로 옮긴다.
- 외부 API 사용은 바뀌지 않는다(`crypto.getRandomValues`, `Date.now`, `newId` 호출 그대로).

## 완료 기준

- [x] 새 세션 리프레시 토큰을 만드는 객체가 `refresh-token.ts`에 한 번만 있다
- [x] 새 테스트가 main 코드에서도 통과하고, 발급 값을 바꾸면 두 구현 모두 실패한다
- [x] CI의 bff typecheck, `biome check`, `lint:deps`, bff 전체 테스트 통과

## 대화 기록

> **사용자**: 주간한도 30프로까지 다시 진행해보자
>
> **Claude**: 주간 사용량이 28%라 17회차를 시작했어요. 새 아키텍처 세션이 설계 중이에요. 이 회차가 끝나면 30%에 가까울 것 같아서, 그때 다시 확인할게요.

## 작업 로그

- 2026-12-11: 두 저장소의 `issue`가 만들던 토큰 객체를 `newSessionRefreshToken`으로 옮기고, 발급 값 계약 테스트를 더했다.
  검증: bff tsc, `biome check`, `lint:deps` 통과. 로컬 PostgreSQL 16 임시 클러스터와 Redis로 bff 전체 테스트를 돌렸다(실패 0).
