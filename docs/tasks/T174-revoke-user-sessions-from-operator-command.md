# T174 — 운영자의 사용자 세션 폐기를 앱과 같은 코드로 한다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-13
- 완료: 2026-12-13

## 배경

"사용자의 모든 세션 끝내기" 규칙이 세 벌 있었다.

1. 앱(`apps/bff/src/modules/auth/router.ts`): changePassword·logoutAll은 `users.setSessionsValidAfter(cutoff)` → `refreshTokens.revokeAllForUser` → `sseConnections.closeAllForUser`.
   deleteAccount는 cutoff 없이 `revokeAllForUser`와 SSE 닫기만 했다.
2. 운영자 SQL 절차(`docs/security/incident-response.md` 2.1): `refresh_tokens` DELETE만 한다.
   `sessions_valid_after`를 찍지 않아, 이미 발급된 액세스 토큰(최대 15분)과 그 SSE가 cutoff 검사에 걸리지 않는다.
3. 운영자 Redis 절차(같은 절): `SMEMBERS` → `DEL`을 명령마다 나눠 실행해 원자적이지 않고(T173 앞 방식), 사용자 인덱스를 `DEL`하며(앱은 읽은 id만 `SREM`),
   cutoff 캐시(`svs:{userId}`)를 갱신하지 않는다.

규칙이 바뀔 때마다(T146·T172·T173) 문서 절차를 손으로 맞춰야 했고, 맞추지 못하면 사고 대응 때 덜 끝낸 폐기가 된다.
OWASP Session Management Cheat Sheet: "All session IDs belonging to the same logical authenticated session must be revoked together".

출처: 47회차 다음 후보 1(#183 리뷰), 48회차 아키텍처 설계.

## 작업 내용

- `modules/auth/end-user-sessions.ts`: `endUserSessions({ users, refreshTokens, userId })` = cutoff 찍기 → 그 사용자의 refresh 세션 전부 폐기. 포트만 받는다.
- router.ts: `revokeAllSessions` → `endAllSessions` = `endUserSessions` + SSE 닫기. changePassword·logoutAll·deleteAccount가 같이 쓴다.
  deleteAccount도 cutoff를 찍게 된다(내부 동작 변경, 화면 변화 없음). 바로 뒤 사용자 행이 지워지므로 결과는 같다.
- session-cutoff-cache.ts: `createSessionCutoffCache({ redisUrl, ttlMs })`(Redis면 Redis, 없으면 LRU). index.ts와 운영자 도구가 같이 쓴다.
- `src/revoke-user-sessions.ts`(`bun run revoke-sessions <USER_ID>`):
  - 인자는 `v.strictTuple([uuid])`. `v.tuple`은 남는 인자를 무시해 `[id, id]`가 통과한다.
  - 사용자 확인 → 앱과 같은 `CachedSessionCutoffUserStore` + `createRefreshTokenStore`로 `endUserSessions` → 보안 이벤트 `auth_sessions_revoked_by_operator`.
  - 없는 사용자 `revoke_user_sessions_user_not_found`, 실패 `revoke_user_sessions_failed`, 둘 다 1로 끝난다.
  - SSE 방송은 하지 않는다. 운영자 도구는 SSE 레지스트리가 없는 별도 프로세스다. 열린 SSE는 핑(25초)마다 하는 세션 확인(T172)이 닫는다.
- incident-response.md: §2 도입 문장과 주의 문단, 2.1 운영자 절차를 `kubectl exec -n tooday deploy/bff -- bun run revoke-sessions <USER_ID>`로, §4 보안 이벤트 표에 행 추가.

바꾸지 않는 것: 2.2 전체 폐기 절차, 앱의 방송·SSE 닫기, refresh 어댑터들, cutoff 규칙(`currentSessionCutoffSeconds`).

## 완료 기준

- [x] 운영자 도구 테스트(실제 프로세스를 띄움, SQL·Redis 백엔드): 대상 세션 전부 폐기 + cutoff 기록, 다른 사용자 그대로, 잘못된 인자·없는 사용자는 1로 끝나고 아무것도 바뀌지 않음, Redis cutoff 캐시 갱신
- [x] 변이 8개가 모두 테스트에서 실패한다(cutoff 생략, 폐기 생략, 캐시 없는 저장소, 사용자 확인 생략, tuple, 보안 이벤트 생략, 라우터가 폐기만, 캐시 팩토리가 항상 메모리)
- [x] bff 전체 테스트(PG+Redis, skip 0), typecheck, biome 통과
- [ ] PR CI 통과

## 대화 기록

> **사용자**: 회차 하나만 더 진행해보자.

## 작업 로그

- 2026-12-13: 아키텍처 설계(48회차). 개발 thread가 코드에서 설계를 확인하고 동의했다.
- 2026-12-13: 구현. `revoke-user-sessions.test.ts` 7 pass / 0 fail(3회 반복).
  변이(revoke-user-sessions·app·multi-instance·session-cutoff-cache 테스트): 원래 코드 110 pass 0 fail, cutoff 생략 4 fail, 폐기 생략 4 fail,
  캐시 없는 저장소 1 fail, 사용자 확인 생략 2 fail, tuple 2 fail, 보안 이벤트 생략 2 fail, 라우터가 폐기만 1 fail, 캐시 팩토리가 항상 메모리 1 fail.
  bff 전체 650 pass / 0 fail(PG 16 + Redis, skip 0), `tsc --noEmit`·biome·lint:deps 통과.
