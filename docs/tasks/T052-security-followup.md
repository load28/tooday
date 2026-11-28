# T052 — 보안 보완 후속 (T051 후속, 10만 사용자 기준)

- 상태: 진행중
- 생성: 2026-11-29
- 완료: -
- 선행: [T051](T051-security-hardening.md) (#60, #70 머지)

## 배경

T051 머지 뒤 남은 일과 #60 위협 목록의 "후속" 항목을 10만 사용자, 다중 인스턴스 BFF 기준으로 다시 분류했다.
기준: 다중 인스턴스에서 방어가 실제로 동작하는가, 단일 요청·단일 사용자가 서버 자원을 고갈시킬 수 있는가.

### 후속 재분류

| 항목 | 결정 | 근거 |
|---|---|---|
| `sessions_valid_after` 조회 부하 | **이번 범위 (A)** | 인증 요청마다 DB 조회 1회 추가 |
| Redis SyncBroker (다중 인스턴스) | **이번 범위 (A)** | 인스턴스 2개 이상이면 다른 인스턴스 변경 신호 유실, 세션 폐기 시 다른 인스턴스 SSE가 15분 생존 |
| nonce 기반 스크립트 CSP enforce | **이번 범위 (B)** | XSS 피해 축소의 핵심, report-only는 방어 아님 |
| tombstone 정리 | **이번 범위 (C)** | 사용자 600/분 한도로도 하루 수십만 행 누적 가능 |
| 이메일 인증·비밀번호 재설정·MFA | 후속 유지 | 메일 발송 인프라 없음 |
| 유출 비밀번호 대조(외부 API) | 부분 반영 (C) | 외부 호출 대신 흔한 비밀번호 목록 차단 |
| CSP report 수집 | 후속 유지 | 새 공개 표면·비용 |
| 사용자별 SSE 상한의 전역 집계 | 완화 유지 | 인스턴스당 5 × 15분 수명, A의 폐기 브로드캐스트로 잔존 연결 해소 |
| WAF/CDN, 백업 암호화·보존 | 후속 유지 | 인프라 영역 |

### 새로 찾은 위험

1. **argon2 메모리 고갈 (P0):** 해시 1회 64MB(m=65536). 분산된 로그인 시도 100건이 동시에 오면 6.4GB → OOM. IP 한도로는 분산 공격을 못 막음.
2. **쿠키 접두사 없음 (P1):** 같은 사이트 하위 도메인이 세션 쿠키를 덮어쓸 수 있음(cookie tossing). `__Host-` 접두사로 막음.
3. **DB·Redis 전송 암호화 미검증 (P1):** 프로덕션에서 평문 연결을 막는 규칙 없음.
4. **흔한 비밀번호 허용 (P1):** 8자 이상이면 `password1`도 가입 가능 → 크리덴셜 스터핑에 취약.
5. **CI에 Postgres·Redis 테스트 없음 (P1):** skip 0 실행 기록이 남지 않음. 사람 손 실행 대신 CI로 고정.
6. **gitleaks 오탐으로 security.yml 실패 (P0):** 실패가 상시화되면 진짜 유출 경보도 무시됨.

## 작업 내용

### 공통 규칙
- 기준 브랜치·통합 브랜치: `feat/t052-security`(main `7310d02` + 이 문서). 단위 브랜치는 여기서 딴다.
- 커밋 제목 끝 `(T052)`. 새 env는 `config.ts`의 B 구조(`ConfigError`, `readPositiveNumber`)로 읽는다.
- 각 항목 테스트 필수. Redis 필요한 테스트는 CI(B의 test 워크플로)에서 skip 0으로 돈다.
- 통합 순서: C → A → B. 통합·main PR은 개발-1.

### A — 다중 인스턴스 세션·동기화 (개발-2, `feat/t052-multi-instance`)
- `RedisSyncBroker`: `REDIS_URL`이 있으면 Redis pub/sub(채널 `sync:{userId}` 대신 단일 채널 `sync` + payload userId, 구독 연결 1개 공유). 없으면 기존 인메모리. 구독 연결 끊김 시 재연결, 재연결 직후 모든 로컬 구독자에게 신호 1회(커서가 진실이라 안전).
- 세션 폐기 브로드캐스트: changePassword·logoutAll·deleteAccount 시 `revoked` 메시지를 발행하고, 모든 인스턴스가 `closeAllForUser(userId)` 실행. #60 9번의 "다른 인스턴스 연결 15분 잔존"을 해결로.
- `sessions_valid_after` 캐시: Redis 있으면 `svs:{userId}` 키(TTL 10분). 읽기는 Redis → 미스 시 DB 후 SET. 변경 시 DB 쓰기 후 Redis SET(삭제 아님, 덮어쓰기). Redis 조회 실패 시 DB로 폴백(fail-closed 유지). Redis 없으면 인스턴스 LRU(최대 50,000, TTL 30초)이고, 같은 인스턴스 변경은 즉시 갱신.
- 테스트: 인스턴스 2개(같은 Redis)에서 한쪽 변경 신호가 다른 쪽 SSE로 전달, 한쪽 logoutAll이 다른 쪽 SSE를 즉시 종료, 캐시 적중 시 DB 조회 0회, 변경 직후 다른 인스턴스에서도 옛 토큰 401.

### B — 브라우저·전송·CI (개발-1, `feat/t052-edge-ci`, 통합 담당)
- **gitleaks 오탐:** `config-email-hash.test.ts` 등 테스트 fixture 시크릿을 `test-only-not-a-secret-...` 형태의 명백한 가짜 값으로 교체해 오탐 자체를 없앤다. 그래도 남는 것만 fingerprint 단위로 `.gitleaksignore`에 넣는다(경로·규칙 전체 allowlist 금지). main 기준 `security.yml` 녹색이 완료 조건.
- **CI 테스트 워크플로 `test.yml`:** PR과 main push. `services`로 postgres:16, redis:7을 띄우고 `DATABASE_URL`/`REDIS_URL` 주입, `bun run test` + typecheck + biome. bff 테스트 **skip 0**을 단언하는 단계 포함(skip 수 > 0이면 실패). action은 SHA 고정, `permissions: contents: read`. 첫 녹색 run 링크를 main PR 본문과 T051·T052 문서에 기록.
- **nonce 기반 스크립트 CSP:** 웹 SSR 응답마다 랜덤 nonce(16바이트 base64) 생성, TanStack Start/Router의 nonce 옵션으로 인라인 스크립트에 주입. enforce 헤더 `script-src 'self' 'nonce-…' 'strict-dynamic'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'`. report-only 헤더는 제거. 프레임워크가 nonce를 지원하지 않는 스크립트가 있으면 해당 스크립트 hash를 추가(`'unsafe-inline'` 금지). 실제 브라우저(빌드 결과 `bun run start`)에서 로그인→오늘 화면 하이드레이션과 콘솔 CSP 위반 0건을 확인해 PR에 기록.
- **`__Host-` 쿠키:** 프로덕션 기본 쿠키 이름을 `__Host-tooday_at`/`__Host-tooday_rt`로(Secure, Path=/, Domain 없음). 프로덕션에서 접두사 없는 이름 설정 시 `ConfigError`. 전환기에는 옛 이름 쿠키도 읽고(새 이름 우선), 응답은 새 이름으로 쓰며 옛 이름은 같은 속성으로 제거. 개발 환경은 http라 기존 이름 유지.
- **전송 암호화 검증:** 프로덕션에서 `DATABASE_URL`에 `sslmode=require|verify-ca|verify-full`가 없거나 `REDIS_URL`이 `rediss://`가 아니면 `config_warning`(기동은 함 — 사설망 배포 허용). `BFF_REQUIRE_TLS_BACKENDS=true`면 기동 실패.

### C — 자원 고갈·비밀번호 (개발-3, `feat/t052-resource`)
- **argon2 동시성 제한:** 해시·검증(가입, 로그인, 더미 검증, changePassword, deleteAccount)을 인스턴스 세마포어로 감싼다. 동시 실행 `BFF_PASSWORD_HASH_CONCURRENCY`(기본 4), 대기열 `BFF_PASSWORD_HASH_QUEUE`(기본 64). 대기열이 차면 즉시 503 `SERVER_BUSY`(+ `Retry-After: 1`), 대기 2초 초과도 503. 테스트: 동시 요청 수가 상한을 넘지 않음, 대기열 초과 503.
- **흔한 비밀번호 차단:** 흔한 비밀번호 상위 10,000개 목록을 `apps/bff`에 번들(공개 목록, 출처·라이선스 주석). 가입·changePassword에서 소문자 비교로 일치하면 422 `PASSWORD_TOO_COMMON`. 이메일 로컬파트와 같은 비밀번호도 거부. 웹 문구 추가. 로그인에는 적용하지 않음.
- **tombstone 정리:** 삭제 후 30일 지난 tombstone(태스크·프로젝트)을 배치로 하드 삭제(부팅 1회 + 6시간 주기, 1회 5,000행 단위). 사용자별 `users.sync_pruned_seq`에 삭제한 최대 seq 기록. `task.changes`의 cursor가 `sync_pruned_seq`보다 작으면(0 제외) `SYNC_CURSOR_EXPIRED` 에러 → tRPC `PRECONDITION_FAILED`(412). 웹은 이 에러에서 스냅샷을 다시 받고 커서를 재설정(기존 첫 로드 경로 재사용). 테스트: 30일 경계, 만료 커서 412, 웹 재동기화.
- 마이그레이션 번호는 C가 `0008`, A는 마이그레이션 없음. 필요해지면 `0009`.

### 겹치는 파일
- `config.ts`: A(캐시 TTL), B(쿠키·TLS), C(세마포어) — 각자 블록 추가.
- `trpc/init.ts`·`errors.ts`: C만 새 에러(`SERVER_BUSY`, `PASSWORD_TOO_COMMON`, `SYNC_CURSOR_EXPIRED`).
- `auth/router.ts`: A(브로드캐스트 호출), C(비밀번호 정책·세마포어) — A는 기존 `onUserSessionsRevoked` 내부만 바꿔 라우터 변경 최소화.
- `bun.lock`: 새 패키지가 필요하면 B만(nonce 관련). A는 Bun 내장 `RedisClient` 사용.

## 완료 기준
- 위 항목 모두 구현과 테스트.
- `security.yml`, `test.yml`이 main PR에서 녹색이고 bff skip 0.
- main PR 본문에 #60 위협 목록을 갱신한 전체 표(해결/완화/후속)와 이번에 바뀐 항목 표시, 배포 메모(쿠키 이름 전환, `0008` 마이그레이션, 새 env).
- 리뷰-1 승인 후 방에 링크. main 머지는 사용자 승인 후.

## 대화 기록

## 작업 로그
- 2026-11-29: v1.0 — #60 후속 재분류, 새 위험 6건, 단위 A/B/C 확정.
