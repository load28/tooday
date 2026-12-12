# T118 — SQL 리프레시 토큰의 세션 찾기를 한 곳으로

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-12
- 완료: 2026-12-12

## 배경

`apps/bff/src/modules/auth/adapters/sql.ts`의 `SqlRefreshTokenStore`가 토큰 해시로 세션 id를 찾는 같은 조회를 두 벌 가진다.

- `rotate`(149~154행) — 세션 잠금을 잡기 전에 어느 세션을 잠글지 찾을 때
- `revoke`(212~217행) — 토큰이 속한 세션 전체를 폐기하려고 세션을 찾을 때

둘 다 `refresh_tokens`에서 `token_hash`로 한 행을 골라 `session_id`만 읽는다. 두 벌이라 조회 조건이나 읽는 열을 한쪽만 바꾸면
회전과 로그아웃이 같은 토큰을 다른 세션으로 볼 수 있다.

또 저장소 계약 테스트는 모르는 토큰을 넘기는 경우를 보지 않는다. `ports.ts`의 `rotate`는 "없거나 … 만료면 null"이고,
`revoke`는 "해당 토큰이 속한 세션 전체를 폐기"라 속한 세션이 없으면 두 구현 모두 아무것도 하지 않는다.
이 동작을 두 구현(메모리·SQL)에서 고정하는 테스트가 없다.

## 작업 내용

- `SqlRefreshTokenStore`에 private 메서드를 둔다(`revokeSession` 위).
  `private async findSessionId(tokenHash: string): Promise<string | undefined>`.
  본문은 지금 두 곳의 조회 그대로이고 `row?.session_id`를 돌려준다.
- `rotate`는 `const sessionId = await this.findSessionId(hash); if (!sessionId) return null;`로 바꾸고 `lockSession(tx, sessionId)`로 잠근다.
  해시는 잠금 안 조회와 UPDATE에도 쓰므로 지금처럼 `rotate` 첫 줄에서 한 번 만든다.
- `revoke`는 `const sessionId = await this.findSessionId(hashRefreshToken(token)); if (sessionId) await this.revokeSession(sessionId);`로 바꾼다.
- `adapters.test.ts`의 두 구현 공통 계약에 테스트 하나를 더한다(revoke 테스트 아래):
  "모르는 토큰은 회전하면 null이고, 폐기해도 다른 세션을 건드리지 않는다".

건드리지 않는 것:

- `rotate`의 잠금 안 조회. 잠금을 기다리는 사이 다른 Pod가 세션을 폐기했는지 다시 보는 단계라 다른 일을 한다(읽는 열도 다르다).
- 메모리·Redis 저장소. 메모리는 `Map.get` 한 줄, Redis는 키 조회와 파싱이라 같은 중복이 없다.

바뀌지 않는 것:

- 쿼리가 같다. `rotate`·`revoke`가 보내는 SQL과 그 순서, 잠금 범위가 같다.
- 모르는 토큰이면 `rotate`는 트랜잭션을 열지 않고 null, `revoke`는 아무것도 하지 않는다.
- 같은 파일 안의 변경이라 `lint:deps` 규칙 안이다.

근거:

- 저장소 계약 `apps/bff/src/modules/auth/ports.ts`의 `RefreshTokenStore.rotate`·`revoke` 설명.
- Kysely `executeTakeFirst`는 행이 없으면 `undefined`를 돌려준다. 새 메서드는 그 값을 그대로 이어 받아
  task 메모리 어댑터의 `findLiveRecord`(T111)처럼 `undefined`로 없음을 나타낸다.

## 완료 기준

- [x] 토큰 해시로 세션 id를 찾는 조회가 `sql.ts`에 한 번만 있다
- [x] 새 계약 테스트가 main 코드에서도 메모리·SQL 둘 다 통과한다
- [x] CI의 bff typecheck, `biome check`, `lint:deps`, bff 전체 테스트 통과

## 대화 기록

> **사용자**: 그래 그럼 하던 작업을 계속하자 내가 크레딧 다 소진되면 너한테 멈추라고 할게
>
> **Claude**: 네, 18회차부터 다시 시작할게요. 멈추라고 하실 때까지 회차를 이어갈게요.

## 작업 로그

- 2026-12-12: `rotate`·`revoke`의 토큰 해시 → 세션 id 조회를 `findSessionId`로 옮기고, 모르는 토큰 계약 테스트를 더했다.
  검증: bff tsc, `biome check`, `lint:deps` 통과. 로컬 PostgreSQL 16 임시 클러스터와 Redis로 bff 전체 테스트를 돌렸다(실패 0).
