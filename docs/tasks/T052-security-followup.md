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

## v1.1 결정 (팀 의견 반영, 2026-11-29)

이 절이 아래 작업 내용과 다르면 이 절이 우선한다.

- **담당 재배치:** gitleaks는 파일 작성자인 개발-2(A)가 맡는다. `sessions_valid_after` 캐시는 D 작성자인 개발-3(C)이 맡는다. 흔한 비밀번호 차단은 A로 옮긴다. skip 0 로컬 실행과 `test.yml`은 개발-1(B)이 맡고, 개발-3이 교차 확인한다.
- **gitleaks:** `security.yml`은 전체 이력을 스캔하므로 값만 바꿔서는 오탐이 남는다. 이미 커밋된 3건(커밋 `1d3ab1b`, `fa6f5f5`, `8f09647`의 `config-email-hash.test.ts:generic-api-key:6`)만 full fingerprint로 `.gitleaksignore`에 넣는다. 경로·규칙 단위 allowlist는 금지한다. 현재 값과 다른 테스트의 비슷한 리터럴은 `test-only-not-a-secret-...`로 바꾼다. 가짜 시크릿을 하나 심은 브랜치에서 여전히 탐지되는지 확인해 PR에 붙인다.
- **캐시 TTL:** Redis와 인스턴스 LRU 모두 TTL은 30초 이하다(`BFF_SESSION_CUTOFF_CACHE_TTL_MS`, 기본 30000, 상한 30000이고 넘으면 `ConfigError`). 변경 시 같은 인스턴스 캐시는 즉시 갱신하고, Redis는 SET으로 덮어쓴다. 다른 인스턴스의 잔여 지연은 30초 이하이고 완화로 표기한다.
- **프록시 hop 필수:** 프로덕션에서 `BFF_TRUSTED_PROXY_HOPS`를 설정하지 않으면 `ConfigError`로 기동에 실패한다. 직접 노출 배포는 `0`을 명시해야 한다(B).
- **Redis 필수:** 프로덕션에서 `REDIS_URL`이 없으면 `ConfigError`로 기동에 실패한다. 단일 인스턴스 배포만 `BFF_SINGLE_INSTANCE=true`를 명시하면 예외로 허용하고 경고를 남긴다(B).
- **skip 0 기록:** 로컬 실행의 명령, bun·Redis·Postgres 버전, pass/skip/fail 수, exit code를 main PR 본문과 이 문서 작업 로그에 남긴다. 같은 내용을 `test.yml`의 녹색 run 링크로도 남긴다. PGlite에서 skip되는 쿼터 경합 테스트는 Postgres(`DATABASE_URL`)에서 도는 테스트로 바꾼다.
- **비밀번호 재설정:** 메일 인프라가 없어 후속으로 유지한다. 재설정을 구현할 때 지켜야 할 요구사항은 토큰 일회성(해시 저장), 만료 15분 이하, 사용자별·IP별 한도, 계정 존재 여부와 무관한 동일 응답, 재설정 후 `sessions_valid_after` 갱신과 리프레시 전체 폐기다.
- **에러 도메인 코드 (C):** tRPC `errorFormatter`가 `data.appCode`에 도메인 코드(`PASSWORD_TOO_COMMON`, `PASSWORD_UNCHANGED`, `SERVER_BUSY`, `SYNC_CURSOR_EXPIRED`, `QUOTA_EXCEEDED` 등)를 싣는다. 코드 목록은 `packages/shared`의 union 타입으로 둔다. 웹은 HTTP 상태가 아니라 `appCode`로 문구를 고른다. 프로덕션 500에는 싣지 않는다.
- **tombstone 예외 (C):** 살아 있는 태스크가 아직 참조하는 삭제된 프로젝트는 정리하지 않는다. 참조가 사라지면 다음 주기에 정리된다.
- **v1.3 캐시 단일화:** cutoff 캐시는 C(#71) 구현 하나만 쓴다. A(#72)는 캐시를 빼고 C 위에 rebase한다. 대신 C는 A의 경합 방지를 들여온다. 미스 때 채우기는 `SET NX`이고, 변경은 더 이른 cutoff로 되돌리지 않는 Lua 덮어쓰기다. Redis TTL도 30초 이하로 둔다(10분 금지). 캐시 쓰기가 실패해도 요청은 성공시키고, error 로그와 함께 재시도한다(잔여 지연은 TTL로 30초 안에 끝남). deleteAccount는 캐시에 삭제 표시를 쓴다. 폐기 브로드캐스트와 `closeAllForUser` 래핑은 A에 둔다.
- **v1.3 담당 재확인:** gitleaks(`.gitleaksignore` 3건과 fixture 교체)와 흔한 비밀번호 차단은 A 몫이다.
- **v1.4 CSP 전체 enforce (B):** 스크립트만 막고 나머지 지시어를 비우지 않는다. enforce 정책은 `default-src 'self'; script-src 'self' 'nonce-…' 'strict-dynamic'; connect-src 'self' <BFF origin>; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`이다. BFF origin은 웹 빌드·런타임 설정에서 받는다. style의 `'unsafe-inline'`만 허용하고 script에는 금지한다. 같은 headless 확인(하이드레이션, 위반 0건, 주입 차단)을 다시 기록한다.
- **v1.4 B 판단 승인:** CI는 `PG_TEST_URL`·`REDIS_TEST_URL`로 주입한다. 옛 쿠키 폴백은 T051 기본 이름만 읽는다. 프록시 hop을 `0`으로 명시해도 경고는 남긴다.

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
- 2026-11-29: v1.1 — 담당 재배치, gitleaks를 이력 fingerprint 3건으로 한정, 캐시 TTL 30초 이하, 프로덕션에서 프록시 hop·Redis 필수, 재설정 요구사항 기록.
- 2026-11-29: v1.2 — 에러 `appCode`(C), 참조 중인 삭제 프로젝트는 정리하지 않음.
- 2026-11-29: v1.3 — cutoff 캐시를 C로 단일화(A의 SET NX와 단조 Lua 반영, TTL 30초 이하), gitleaks와 흔한 비밀번호는 A.
- 2026-11-29: v1.4 — 웹 CSP 전체 지시어 enforce, B 판단 4건 중 3건 승인. skip 0 기록: test.yml run 46196474954, bun 1.3.13 / PostgreSQL 16.16 / Redis 7.4.12, bff 424 pass / 0 skip / 0 fail, exit 0(#73 `e067796`).
- 2026-11-29: B skip 0 로컬 실행 — `PG_TEST_URL=postgres://postgres:postgres@127.0.0.1:5432/tooday_test_b REDIS_TEST_URL=redis://127.0.0.1:6390 scripts/ci/bff-test-no-skip.sh`(bun 1.4.4, PostgreSQL 17.12, Redis 8.0.2) → bff 424 pass / 0 skip / 0 todo / 0 fail, exit 0. PGlite 쿼터 경합 테스트는 실제 PostgreSQL 풀에서 돈다.
