# T172 — 열린 SSE가 핑마다 세션을 다시 확인해, 폐기된 세션의 스트림을 닫는다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-13
- 완료: 2026-12-13

## 배경

SSE(`/sync/events`)는 접속할 때 한 번만 인증한다(`apps/bff/src/modules/auth/middleware.ts`의 `requireAuth`).
그 뒤 세션이 폐기돼도 스트림을 닫는 길은 `closeAllForUser` + Redis `revoked` 방송 하나뿐이고, 이 길을 타는 것은 비밀번호 변경·모든 기기 로그아웃·계정 삭제 셋뿐이다.

그래서 아래 경우에는 이미 열린 스트림이 최대 수명(기본 15분)까지 열려 있었다.

- 한 기기 로그아웃, 리프레시 재사용 탐지, 운영자 수동 폐기(SQL·`redis-cli`)
- Redis 구독이 끊긴 사이 놓친 폐기 방송

`docs/security/incident-response.md` 2절 주의와 `apps/bff/src/platform/redis-sync-broker.ts` 클래스 주석이 이 공백을 "15분까지"로 적고 있었다.
출처: 46회차 다음 후보 1, 보안 검토 "한 기기 로그아웃은 그 기기 SSE를 즉시 끊지 않음".

## 작업 내용

스트림의 권한을 요청 인증과 같은 기준(세션 저장소의 라이브니스, `sessions_valid_after`)으로 계속 확인한다.

- `session-liveness.ts`: 인증 규칙 2)·3)을 `isSessionStillLive({ claims, refreshTokens, users })`로 꺼낸다. 조회가 실패하면 false(fail-closed 그대로).
  `verifyLiveClaims`(토큰 검증 + `isSessionStillLive` → 클레임)와 `verifyLiveSession`(→ userId, 기존 시그니처)이 이것을 쓴다.
- `middleware.ts`: `verifyLiveClaims`로 인증하고, `auth`에 `userId`와 그 클레임으로 세션을 다시 확인하는 `isSessionStillLive`를 넣는다.
- `app.ts`: SSE 루프가 핑 차례마다(sleep 뒤, 기존 aborted·최대 수명 검사 다음) `isSessionStillLive()`를 부르고, false면 핑 대신 루프를 끝낸다.
  `finally`가 구독·임대·슬롯을 기존 경로대로 정확히 한 번 반환한다.
- 닫힌 뒤: 스트림이 정상 종료 → EventSource 재접속 → 401 → 웹이 refresh 시도 → 실패면 세션 상실. 최대 수명으로 닫힐 때와 같은 흐름이라 웹은 바꾸지 않는다.
- 문서·주석을 실제 범위에 맞게 고친다: `incident-response.md` 2절 주의, `authentication-architecture.md` 즉시 무효화 절, `redis-sync-broker.ts` 클래스 주석, `app.ts` 최대 수명 주석.

바뀌지 않는 것: 요청 인증 결과와 fail-closed, tRPC 컨텍스트, 전체 폐기의 즉시 방송(`closeAllForUser` + `revoked`), 최대 수명·지터·재접속 간격·핑 간격,
연결 상한·슬롯, 방송 메시지 형식, 웹. JWT 만료는 핑 때 다시 보지 않는다(최대 수명 = 액세스 수명이 이미 상한, T051 v1.2).

기각한 대안: 한 기기 로그아웃·재사용 탐지마다 그 세션 스트림을 밀어서 닫기. 폐기 경로마다 닫기를 붙여야 하고(포트·어댑터 3개·레지스트리·방송 형식 변경),
그래도 운영자 수동 폐기와 방송 유실은 덮지 못하며, 새 폐기 경로가 생길 때마다 다시 붙여야 한다.

비용: 열린 스트림 하나당 25초에 한 번, 요청 인증과 같은 조회 2개(운영은 Redis `EXISTS` + cutoff 캐시 `GET`).

## 완료 기준

- [x] 가짜 타이머로 세 경우를 고정한다: 세션이 살아 있으면 핑, 로그아웃한 세션이면 닫힘, `sessions_valid_after`보다 먼저 발급된 액세스면 닫힘
- [x] 변이마다 테스트가 실패한다: 핑 때 확인 없음, 라이브니스만 확인, cutoff만 확인, 접속 때 결과 재사용, 조회 오류면 살아 있음
- [x] bff 전체 테스트(PG+Redis), typecheck, biome, lint:deps 통과
- [ ] PR CI 통과

## 대화 기록

> **사용자**: 두 회차만 진행해보자

## 작업 로그

- 2026-12-13: 아키텍처 설계(47회차). 단일 폐기 경로마다 밀어서 닫는 46회차 안을 기각하고 핑마다 세션을 다시 확인하는 구조로 정했다.
- 2026-12-13: 구현. SSE 테스트 묶음 5회 반복 모두 통과.
  변이(app.test + session-liveness.test + session-cutoff-cache.test): 원래 코드 101 pass / 0 fail, 핑 때 확인 없음 2 fail, 라이브니스만 확인 1 fail,
  cutoff만 확인 1 fail, 접속 때 결과 재사용 2 fail, 조회 오류면 살아 있음 2 fail.
  bff 전체 641 pass / 0 fail(PG + Redis), typecheck·biome·lint:deps 통과.
