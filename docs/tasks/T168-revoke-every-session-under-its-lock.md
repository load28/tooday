# T168 — 사용자 전체 폐기가 진행 중인 회전의 새 토큰을 놓치지 않게 한다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-13
- 완료: 2026-12-13

## 배경

보안 검토(13일)에서 "추정, 미재현"으로 남긴 경합을 이번에 재현했다.

- 회전(`SqlRefreshTokenStore.rotate`, `apps/bff/src/modules/auth/adapters/sql.ts`)은 세션 잠금(`pg_advisory_xact_lock(7002, hashtext(session_id))`, T063) 안에서
  옛 행을 `UPDATE`(supersede)한 뒤 새 행을 `INSERT`한다.
- 사용자 전체 폐기(`revokeAllForUser`)는 잠금 없이 `DELETE FROM refresh_tokens WHERE user_id = …` 한 문장이었다.
  회전이 옛 행을 고친 뒤 커밋 전에 이 문장이 오면, 옛 행의 행 잠금을 기다렸다가 옛 행만 지운다. 새 행은 그 문장의 스냅샷 밖이라 남는다
  (PostgreSQL 문서 13.2.1 Read Committed: 각 문장은 시작 시점 스냅샷을 보고, `UPDATE`/`DELETE`는 잠긴 행을 기다린 뒤 그 행의 갱신본만 다시 평가한다).
- 결과: 비밀번호 변경·모든 기기 로그아웃 직전의 회전이 세션 행을 남긴다. 앱 경로는 `users.sessions_valid_after`가 그 세션의 refresh와
  액세스(iat가 cutoff보다 이름)를 막지만(`session-liveness.ts`의 `verifyLiveSession`), 행이 남아 `isSessionLive`는 스윕 전까지 true다.
  `docs/security/incident-response.md` 2.1의 운영자 SQL은 cutoff도 찍지 않아, 계정 탈취 대응 중 공격자가 마침 회전하면 세션이 그대로 산다.
- 재현(PG 16, main 5e721d2): 사용자 행을 `FOR UPDATE`로 잡아 두 회전을 `INSERT`의 외래 키 검사에서 멈추고 전체 폐기를 시작한 뒤 놓아주면,
  두 회전 모두 성공하고 새 토큰 2행이 남아 두 세션이 살아 있다.

## 작업 내용

세션 폐기는 언제나 세션 잠금을 거친다는 T063의 불변식을 전체 폐기에도 적용한다.

- `revokeAllForUser`: 그 사용자의 세션 ID를 읽고, 세션마다 기존 `revokeSession`(세션 잠금 → `DELETE WHERE session_id`)을 부른다.
  잠금을 얻은 뒤의 새 문장이라 진행 중이던 회전이 커밋한 새 행까지 지운다. 세션마다 트랜잭션 하나·잠금 하나라 잠금 순서 문제가 없다.
  세션 ID를 읽은 뒤 새로 로그인한 세션은 건드리지 않는다(Redis 어댑터의 "읽은 세션만 지운다"와 같은 의미).
- 운영 런북 2.1 PostgreSQL: 한 트랜잭션에서 그 사용자의 세션 잠금을 모두 잡은 뒤 `DELETE`한다. 잠금 키는 앱과 같다(`hashtext(session_id::text)`).
  근거: PostgreSQL 문서 13.3.5 Advisory Locks(트랜잭션 수준 잠금은 트랜잭션 끝에 풀린다).
- 테스트: `apps/bff/src/modules/auth/adapters/sql.test.ts`(새 파일). 시간 대신 `pg_stat_activity`의 잠금 대기 수로 순서를 맞춘다.
  사용자 행을 잡은 트랜잭션이 두 회전을 `INSERT`에서 멈추게 하고(대기 2), 전체 폐기가 잠금에서 기다릴 때(대기 3) 놓아준다.
  두 회전 성공, 그 사용자 행 0, 두 세션 not live, 새 토큰 회전 null을 확인한다.

Redis 어댑터는 바꾸지 않는다. 회전 Lua가 세션 키가 없으면 `revoked`를 돌려주고 라이브니스도 세션 키로 보므로 같은 경합이 없다.

기각한 대안: 한 트랜잭션에서 모든 세션 잠금을 잡고 `user_id`로 지우기. 결과는 같지만 기존 `revokeSession` 경로를 두 벌로 만든다.

바뀌지 않는 것: 포트·라우터·Redis·메모리 어댑터, cutoff 흐름, 회전 코드, 화면. 기존 계약 테스트(다른 사용자는 건드리지 않음, 폐기 후 새 로그인)가 그대로 지킨다.

## 완료 기준

- [x] 새 테스트가 고친 코드에서 통과(5회 반복)하고, 변이 4개(옛 코드, 잠금 없는 세션별 삭제, 첫 세션만, 잠금 전에 읽은 해시로 삭제)에서 모두 실패한다
- [x] 런북 SQL이 psql에서 실행된다
- [x] bff 전체 테스트(PG+Redis), typecheck, biome 통과
- [ ] PR CI 통과

## 대화 기록

> **사용자**: 회차 하나만 더 진행햐보자

## 작업 로그

- 2026-12-13: 아키텍처 설계(45회차). 경합 재현, PostgreSQL 문서 13.2.1·13.3.5 확인, 런북 SQL의 잠금 키가 앱과 같음을 테스트로 확인했다.
- 2026-12-13: 구현. 새 테스트 5회 반복 통과, 변이 4개 모두 실패, bff 전체 636 pass / 0 fail(PG 16 + Redis), `tsc --noEmit`·biome 통과.
  런북 SQL을 psql로 실행해 문법을 확인했다.
- 2026-12-13: 아키텍처 대조 지적 반영. 배경의 앱 경로 피해 문장을 `verifyLiveSession`(iat가 cutoff보다 이르면 거부)에 맞게 고쳤다.
