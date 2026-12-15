# T176 — 모든 사용자의 세션 폐기를 운영자 명령 하나로 한다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-16
- 완료: 2026-12-16

## 배경

침해 대응 런북 2.2(모든 사용자 세션 폐기)는 손 명령이었다(`docs/security/incident-response.md` 2.2).

- PostgreSQL: `TRUNCATE refresh_tokens;`를 psql로 직접 친다.
- Redis: `refresh:*`, `session:*`, `user-sessions:*` 패턴을 `redis-cli`의 `SCAN` + `DEL`로 지운다.

키 접두사와 지우는 순서를 런북이 따로 들고 있어, 저장소 구조가 바뀌면 손으로 맞춰야 했다.
보안 이벤트도 남지 않았다. 2.1(한 사용자)은 T174에서 앱 코드의 명령(`bun run revoke-sessions <USER_ID>`)으로 옮겼다.

출처: 48회차 다음 후보 A, 49회차 아키텍처 설계.

## 작업 내용

- `RefreshTokenStore.revokeAll()`(`apps/bff/src/modules/auth/ports.ts`): 모든 사용자의 모든 세션을 폐기한다.
  - SQL(`adapters/sql.ts`): `truncate table refresh_tokens`. `TRUNCATE`는 ACCESS EXCLUSIVE 잠금을 잡으므로 진행 중인 회전 트랜잭션이 끝나기를 기다린 뒤 그 새 토큰까지 지운다.
    `DELETE`는 시작할 때의 스냅샷에 없던 새 행을 남긴다(테스트와 변이로 확인).
  - Redis(`adapters/redis.ts`): `session:` → `refresh:` → `user-sessions:` 순서로 `SCAN` + `UNLINK`.
    `SCAN`은 순회 내내 있던 키를 빠짐없이 돌려준다. 세션 키를 먼저 지우면 세션 확인(`EXISTS`)과 회전 스크립트(`revoked`)가 그 단계에서 옛 세션을 모두 거부한다.
    다른 기능의 키(`svs:`, `ratelimit:`, `sse:`)는 남는다. 클러스터 모드 비활성(단일 샤드)을 전제로 한다(회전 스크립트와 같은 전제).
  - 메모리(`adapters/memory.ts`): 맵을 비운다.
- `src/revoke-user-sessions.ts`: 인자를 `<USER_ID>` 또는 `--all-users` 하나로 받는다(`v.union` + `v.strictTuple`).
  `--all-users`는 `revokeAll` 뒤 보안 이벤트 `auth_all_sessions_revoked_by_operator`를 남기고, 실패하면 `revoke_all_sessions_failed`를 남기고 1로 끝난다.
- `platform/security-events.ts`: 이벤트 이름 추가.
- incident-response.md: §2 주의 문단, 2.2를 `kubectl exec -n tooday deploy/bff -- bun run revoke-sessions --all-users`로, §4 보안 이벤트 표에 행 추가.

기각한 대안:
- 사용자마다 `endUserSessions`를 도는 방식: 로컬 1만 명 측정에서 7.8~15.5초(네트워크 왕복 없이)가 걸려, 대규모에서는 손 명령보다 보호가 늦어진다.
- `sessions_valid_after`를 모든 사용자에 찍기: 전체 삭제가 완전하므로 필요 없다. 그대로 둔다.

알고 둔 것:
- 명령이 도는 동안 새로 로그인한 세션은 남을 수 있다(런북에 적음).
- 그런 세션의 `user-sessions:` 인덱스가 지워질 수 있다. 나중에 그 사용자를 폐기하면 cutoff(`sessions_valid_after`)가 세션 확인(`session-liveness.ts`)과 회전(`router.ts`)을 막으므로 보안 영향은 없다.
- `TRUNCATE`가 잠금을 기다리는 동안 다른 쿼리가 뒤에 줄을 선다. 회전 트랜잭션은 짧고 `statement_timeout`(10초)이 상한이다.

바꾸지 않는 것: 2.1 한 사용자 폐기 경로, `sessions_valid_after`, 앱의 폐기 방송, 다른 기능의 Redis 키.

## 완료 기준

- [x] 저장소 계약(메모리·SQL): 모든 사용자의 세션이 끝나고 회전할 수 없으며, 그 뒤 로그인한 세션은 산다. 동시에 두 번 돌아도 둘 다 성공한다.
- [x] SQL: 회전 트랜잭션 도중 온 `revokeAll`이 회전이 끝난 뒤 그 새 토큰까지 지운다(잠금 대기를 확인하며 순서를 정해 재현).
- [x] Redis: 세션 키부터 지운다. `SCAN` 한 번에 오지 않는 수(1,200세션)도 모두 지우고 다른 기능의 키는 남는다. 동시에 두 번 돌아도 키가 남지 않는다.
- [x] 명령(실제 프로세스, SQL·Redis 백엔드): `--all-users`가 모든 세션을 끝내고 `sessions_valid_after`는 그대로, 보안 이벤트를 남긴다.
  잘못된 인자 6종은 아무것도 바꾸지 않고 1. Redis에 닿지 않으면 실패 이벤트를 남기고 1.
- [x] 변이 13개가 모두 테스트에서 실패한다.
- [x] bff 전체 테스트(PG 16 + Redis, skip 0), typecheck, biome, lint:deps 통과
- [ ] PR CI 통과

## 대화 기록

> **사용자**: 회차를 10개 진행해보자

## 작업 로그

- 2026-12-16: 아키텍처 설계(49회차). 개발 thread가 코드에서 설계를 확인하고 동의했다.
- 2026-12-16: 구현. 동시에 두 번 도는 경우의 테스트(저장소 계약·Redis 통합)를 더했다.
  변이 13개(TRUNCATE→DELETE, 메모리 no-op, Redis 접두사 빠짐 2종, 세션 키를 마지막에, SCAN 한 번만, 패턴이 모든 키, 여분 인자 허용,
  보안 이벤트 빠짐, `--all-users`가 아무것도 안 함, 실패 이벤트 이름, 실패해도 0, 한 사용자 경로가 전체 폐기): 모두 실패.
  bff 전체 670 pass / 0 fail, `tsc --noEmit`·biome·lint:deps 통과.
- 2026-12-16: #189 리뷰 반영(수정 요청 1). 2.1의 잘못된 인자 문장을 `--all-users`(2.2)까지 포함한 범위로 고쳤다(테스트 이름과 같은 범위).
