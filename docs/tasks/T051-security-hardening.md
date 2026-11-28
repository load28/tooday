# T051 — 보안 보완 (10만 사용자 기준)

- 상태: 완료
- 생성: 2026-11-28
- 완료: 2026-11-29

## 배경

요구사항: 투데이(load28/tooday)의 보안을 일반적인 10만 사용자 규모 서비스 기준으로 보완한다.
기준선: OWASP ASVS L1 + API Security Top 10 중 이 저장소에 해당하는 항목. 10만 규모라
BFF는 여러 인스턴스로 뜬다고 가정하고, 공유 상태가 필요한 방어(레이트 리밋)는 Redis가 있으면 Redis를 쓴다.

### 점검 결과 (main `46f40d1` 기준)

이미 잘 되어 있는 것(건드리지 않는다)
- 비밀번호 해시 `Bun.password`(argon2id), 이메일 소문자 정규화 + DB unique (`apps/bff/src/modules/auth/adapters/sql.ts`, `platform/db/migrations.ts:17`).
- 액세스 JWT HS256 15분 + 세션 라이브니스, 리프레시는 해시 저장·회전·재사용 탐지·idle/absolute 만료 (`modules/auth/*`).
- 인증 쿠키 httpOnly·SameSite=Lax·프로덕션 Secure (`modules/auth/cookies.ts`), 웹 JS는 토큰을 만지지 않음.
- 태스크·프로젝트 쿼리가 전부 `user_id`로 스코프됨 (`modules/task/adapters/sql.ts`) → IDOR 없음.
- CORS는 허용 origin 목록 + credentials (`app.ts`).

빈틈 (우선순위 순)
| # | 위험 | 근거 | 등급 |
|---|------|------|------|
| 1 | 로그인·회원가입·리프레시에 레이트 리밋 없음 → 크리덴셜 스터핑·무차별 대입·가입 스팸 | `modules/auth/router.ts` | P0 |
| 2 | 런타임 의존성에 critical/high 취약점 (seroval·hono·undici·zod 등, `bun audit` 88건: critical 2, high 39) | `bun.lock` | P0 |
| 3 | 입력 길이·범위 상한 없음(제목·이름·id·비밀번호·조회 기간) + 바디 크기 제한 없음 → 저장소·CPU DoS(긴 비밀번호 argon2) | `packages/shared/src/task.ts`, `auth.ts`, `app.ts` | P0 |
| 4 | 보안 헤더 없음(BFF·웹 모두), CSRF는 SameSite=Lax에만 의존 | `app.ts`, `apps/web/vite.config.ts` | P1 |
| 5 | 프로덕션 설정 검증 약함: JWT 시크릿 길이·dev 기본값 재사용 미검사, origin 검증 없음, 숫자 env NaN 통과 | `platform/config.ts` | P1 |
| 6 | 500 응답·tRPC 에러에 내부 메시지 노출 가능, `X-Request-Id`를 검증 없이 로그에 기록 | `trpc/init.ts`, `platform/logging.ts` | P1 |
| 7 | 로그인 타이밍으로 가입 여부 노출(없는 이메일은 해시 검증 생략) | `adapters/sql.ts verifyCredentials` | P1 |
| 8 | 네이티브(Bearer) 로그아웃이 리프레시를 폐기하지 못함(쿠키만 봄) | `router.ts logout` | P1 |
| 9 | SSE 연결 수 제한 없음 → 연결 고갈 | `app.ts SYNC_EVENTS_PATH` | P2 |
| 10 | CI에 보안 검사 없음(감사·시크릿 스캔·의존성 업데이트) | `.github/workflows/`는 Pages 배포뿐 | P2 |

범위 밖(후속): 이메일 인증·비밀번호 재설정·2FA, 계정 잠금 알림, 감사 로그, WAF/CDN 설정, 저장 데이터 암호화, SSE 브로커 다중 인스턴스화(보안이 아닌 확장성).

## 작업 내용

### 공통 규칙
- 에러 응답 형식은 기존 `ApiError`/tRPC 에러 그대로. 새 도메인 에러 코드는 `RATE_LIMITED` 하나(→ tRPC `TOO_MANY_REQUESTS`, HTTP 429, `Retry-After` 초 단위 헤더).
- 모든 한도 값은 `platform/config.ts`의 env로 바꿀 수 있게 하고, 기본값은 이 문서 값.
- 각 항목마다 테스트(정상·거부 경계) 필수. 기존 테스트는 전부 통과 유지.
- 클라이언트 IP: `BFF_TRUSTED_PROXY_HOPS`(기본 0). 0이면 소켓 주소(`hono/bun`의 `getConnInfo`), N>0이면 `X-Forwarded-For`를 오른쪽에서 N번째 값. 헬퍼 `getClientIp(c, config)`는 A가 `platform/client-ip.ts`에 만든다.

### A — 인증·남용 방지 (개발-2, `feat/t051-auth`)
1. **레이트 리밋 모듈** `platform/rate-limit/`: 포트 `RateLimiter.hit(key, limit, windowMs) → { allowed, retryAfterMs }`. 어댑터는 메모리(고정 윈도, 테스트·단일 인스턴스)와 Redis(`INCR` + 첫 hit에 `PEXPIRE`, 원자적). `REDIS_URL`이 있으면 Redis, 없으면 메모리 — 리프레시 저장소 선택 방식과 같게.
2. **한도(기본값)**
   - `auth.login`: IP당 20회/분, 이메일(정규화)당 10회/15분. 둘 중 하나라도 넘으면 429. 이메일 키는 해시(sha256)로 저장.
   - `auth.signup`: IP당 5회/시간.
   - `auth.refresh`: IP당 60회/분.
   - 그 외 tRPC 전체: 인증 사용자 userId당 600회/분, 익명 IP당 300회/분.
   - SSE `/sync/events`: 사용자당 동시 연결 5개(인스턴스 로컬 카운트로 충분). 넘으면 429.
3. **비밀번호 상한**: `signupRequestSchema.password` 최대 128자, `loginRequestSchema.password` 최대 128자(`packages/shared/src/auth.ts` — 이 파일은 A 소유). 이메일 최대 254자, 이름 최대 50자.
4. **로그인 타이밍 균일화**: 사용자가 없을 때도 고정 더미 해시로 `Bun.password.verify`를 한 번 수행.
5. **로그아웃 폐기**: `logoutRequestSchema { refreshToken?: string }` 추가. `ctx.refreshToken ?? input.refreshToken`을 폐기. 로그아웃은 액세스가 만료돼도 되도록 `sessionProcedure`가 아닌 `publicProcedure`로 두고, 폐기할 토큰이 없으면 쿠키만 지우고 `ok: true`.
6. **웹 처리**: 로그인·회원가입 폼이 `TOO_MANY_REQUESTS`를 받으면 "시도가 너무 많아요. 잠시 후 다시 시도해 주세요." 문구(`shared/i18n/ko.ts`)를 보여 준다.

### B — HTTP 경계 하드닝 + 통합 (개발-1, `feat/t051-edge`)
1. **BFF 보안 헤더**(`hono/secure-headers`): `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Cross-Origin-Resource-Policy: same-site`, `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`, 프로덕션만 `Strict-Transport-Security: max-age=31536000; includeSubDomains`.
2. **CSRF 방어**: GET/HEAD/OPTIONS가 아닌 요청 중 쿠키 자격증명이 실린 요청은 `Origin`(없으면 `Referer`의 origin)이 `allowedOrigins`에 있어야 한다. 둘 다 없거나 불일치면 403 `FORBIDDEN_ORIGIN`. `Authorization: Bearer`만 있고 쿠키가 없는 요청(네이티브)은 면제. 추가로 tRPC POST는 `Content-Type: application/json`만 허용(415).
3. **바디 제한**: `hono/body-limit` 100KB, 넘으면 413.
4. **에러 노출 차단**: tRPC `errorFormatter`에서 프로덕션 `INTERNAL_SERVER_ERROR`는 메시지를 고정 문구로 바꾸고 `stack` 제거. DomainError 메시지는 유지. `isDev`는 `NODE_ENV !== 'production'`.
5. **요청 ID 검증**: `X-Request-Id`는 `^[A-Za-z0-9._-]{8,64}$`일 때만 수용, 아니면 새로 생성.
6. **프로덕션 설정 검증**(`loadConfig`): JWT 시크릿 32바이트 이상이고 dev 기본값과 다를 것, `allowedOrigins`가 비어 있지 않고 전부 `https://`이며 `*` 금지, 숫자 env가 NaN·음수면 기동 실패. 실패 메시지는 어떤 env인지 알려 주되 값은 찍지 않는다.
7. **쿠키 제거 속성 일치**: 삭제 쿠키도 httpOnly·Secure·SameSite를 설정과 같게.
8. **웹 보안 헤더**(nitro `routeRules` 또는 서버 미들웨어, 모든 경로): `X-Content-Type-Options`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`, 프로덕션 HSTS. CSP는 강제 `frame-ancestors 'none'; object-src 'none'; base-uri 'self'` + 보고 전용 `Content-Security-Policy-Report-Only: default-src 'self'; connect-src 'self' <BFF origin>; img-src 'self' data:; style-src 'self' 'unsafe-inline'`(하이드레이션 스크립트 때문에 script는 보고 전용으로 시작, 강제는 후속).
9. **통합**: C → B → A 순 squash 머지, 통합 브랜치 `feat/t051-security`, main PR.

### C — 입력 경계·의존성·CI (개발-3, `feat/t051-input-deps`)
1. **입력 상한**(`packages/shared/src/task.ts`, 그 외 auth.ts 제외 shared 파일): 태스크 제목 최대 200자, 프로젝트 이름 최대 50자, id 문자열 최대 64자(요청 스키마의 모든 id·projectId), `durationMin` 최대 1440, `taskRangeRequestSchema`는 `from ≤ to`이고 기간 62일 이하, `syncChangesRequestSchema.cursor`는 `Number.MAX_SAFE_INTEGER` 이하. 웹 입력 필드에 같은 `maxLength`를 걸고, 초과 시 문구는 기존 이슈 매핑 방식대로.
2. **의존성**: 런타임 의존성 기준 `bun audit --prod --audit-level=high` 0건. 개발 의존성 high/critical은 메이저 업이 없는 범위에서 최대한 해소하고, 남는 건 PR 본문에 이유와 함께 표로 남긴다. 필요하면 루트 `overrides` 사용. 업그레이드 후 typecheck·test·build 통과.
3. **CI 보안 워크플로** `.github/workflows/security.yml`: PR과 주 1회 cron. `bun install --frozen-lockfile` → `bun audit --prod --audit-level=high` → gitleaks 시크릿 스캔. 권한은 `contents: read`만.
4. **Dependabot** `.github/dependabot.yml`: `bun`(루트)·`github-actions` 주 1회, 마이너·패치 그룹화.

### v1.1 추가 결정 (리뷰-1 질문 · 재점검 결과)

**결정**
- Redis 장애: login/signup/refresh 한도는 인스턴스 메모리 한도로 폴백, 그 외 한도는 통과(fail-open) + 경고 로그 1분 1회 (A).
- `getClientIp`: XFF 항목이 `BFF_TRUSTED_PROXY_HOPS`(N)보다 적으면 소켓 주소, 충분하면 오른쪽에서 N번째. 맨 왼쪽 값은 절대 쓰지 않음 (A).
- 프로덕션에서 `BFF_TRUSTED_PROXY_HOPS=0` 또는 `REDIS_URL` 미설정이면 기동은 하되 `config_warning` 경고 로그 (B). 통합 PR 본문 "배포 메모"에 두 값 명시 (개발-1).
- 익명 IP 일반 한도(300/분)는 `pub.*`와 `auth.getCurrentUser` 쿼리에는 적용하지 않음 — 웹 SSR이 서버 IP 하나로 BFF를 부르므로 전체가 함께 막히는 것을 막기 위함. 인증 엔드포인트 한도는 그대로 (A).

**추가 항목**
- A — 보안 이벤트 로그: `auth_login_failed`, `auth_login_succeeded`, `auth_signup`, `auth_refresh_reuse_detected`, `rate_limited` 를 구조화 로그로 남김. 필드는 `requestId`, `ip`, `userId`(알 때), `emailHash`(서버 시크릿 HMAC). 원문 이메일·비밀번호·토큰은 절대 로그 금지 — 테스트로 검증.
- B — DB 가드: `pg.Pool`에 `statement_timeout` 10s, `idle_in_transaction_session_timeout` 10s, `connectionTimeoutMillis` 5s (env로 조정 가능). `forbidden_origin` 이벤트 로그도 B.
- C — 사용자별 쿼터: 삭제되지 않은 태스크 ≤ 10,000, 프로젝트 ≤ 200. 초과 시 새 도메인 에러 `QUOTA_EXCEEDED` → tRPC `UNPROCESSABLE_CONTENT`(422). `init.ts` 매핑은 C 블록 한 줄.
- C — 공급망/설정: 모든 workflow의 서드파티 action을 커밋 SHA로 고정(주석에 태그), dependabot이 갱신. `docker-compose.yml` 포트를 `127.0.0.1:`로 바인딩(개발용 기본 비밀번호 외부 노출 방지).

### v1.2 추가 결정 (리뷰-1 2차 점검)
- SSR IP 묶임: v1.1의 결정(익명 IP 한도에서 `pub.*`, `auth.getCurrentUser` 제외)으로 해결. 시크릿 헤더로 클라이언트 IP를 전달하는 방식은 도입하지 않음. 인증 mutation은 브라우저가 BFF를 직접 부르므로 IP 한도 유지 (A).
- 웹 응답에서 토큰 제거: `login`/`signup`/`refresh`는 요청 헤더 `X-Client: native`가 있을 때만 본문에 `accessToken`/`refreshToken`을 싣고, 그 외(웹)에는 쿠키만 설정하고 본문에는 `user`(refresh는 성공 여부)만. 응답 스키마는 토큰 필드를 optional로 (A, 웹 타입 영향은 A가 함께 수정).
- 프로덕션 `DATABASE_URL` 필수: 없으면 기동 실패 (B). `REDIS_URL`, `BFF_TRUSTED_PROXY_HOPS`는 경고 유지.
- SSE 최대 수명 15분: 서버가 연결을 닫고 클라이언트는 기존 재연결 로직으로 다시 붙음. 재연결 시 인증을 다시 확인하므로 폐기된 세션의 연결이 정리됨 (A).
- 가입의 `EMAIL_TAKEN` 노출: 위협 목록에 "완화"(가입 한도)로 기재. 계정 관리 부재는 v1.1 단위 D로 해결.

### v1.3 추가 결정 (개발-1 B 구현 중 발견)
- 로그 위조 방지 (B): 로거는 `level`/`time`/`message` 예약 키를 사용자 필드가 덮어쓰지 못하게 하고(예약 키를 마지막에 씀), pretty 포맷은 값의 CR/LF를 이스케이프. 테스트로 고정.
- 마이그레이션 (B): `statement_timeout`이 걸리지 않는 별도 커넥션(또는 세션에서 `SET statement_timeout = 0`)으로 실행.
- 로그인 CSRF (B): `Origin` 헤더가 있는 모든 non-GET 요청은 쿠키 유무와 관계없이 allowlist 밖이면 403 `FORBIDDEN_ORIGIN`. `Origin` 없는 요청(네이티브)은 기존 규칙대로 쿠키가 있을 때만 Origin/Referer 요구.
- CORS `exposeHeaders`에 `Retry-After` 추가 (B).
- GET 부작용 금지 (B): 모든 mutation 프로시저가 GET으로 호출되면 거부되는지 테스트로 고정. 부작용 있는 로직은 mutation으로만 둔다는 규칙을 CLAUDE.md 보안 절에 한 줄 추가.
- CSP report-only의 `report-uri`: 수집 엔드포인트는 만들지 않음(새 공개 표면·비용). 스크립트 CSP를 nonce 기반 enforce로 전환하는 것은 위협 목록 "후속".

### v1.4 추가 결정 (개발-2 A PR #58 확인 사항)
- 이메일 키: sha256 대신 서버 시크릿 HMAC 채택(레이트 리밋 키와 로그 `emailHash` 동일 값).
- `X-Client`는 CORS 허용 헤더에 넣지 않음(브라우저 문맥에서 본문 토큰 금지). 네이티브는 RN 네이티브 fetch.
- 비밀번호 상한 128은 signup·changePassword에만. login 스키마는 1024자까지 허용해 기존 장문 비밀번호 사용자가 잠기지 않게 함 (A).
- logout 입력은 생략 가능(`undefined`/빈 body 허용)으로 해서 배포 직후 옛 화면에서도 400이 나지 않게 함 (A).
- IPv6 클라이언트는 /64 프리픽스 단위로 IP 한도 키를 묶음 (A, 테스트 포함).
- SSE 동시 연결 수 인스턴스별 집계: 위협 목록 "완화"(인스턴스당 5, 15분 수명) + Redis SyncBroker와 함께 "후속".

### v1.5 추가 결정 (리뷰-1 A 리뷰)
- IPv6 /64 묶기는 이번 A 범위(v1.4 재확인). `::ffff:` IPv4 매핑 주소는 IPv4로 정규화. 로그 `ip`는 원래 주소.
- 이메일 HMAC 키는 JWT 시크릿과 분리: `BFF_EMAIL_HASH_SECRET`, 프로덕션 32바이트 이상·개발 기본값 금지 (A, 검증 규칙은 B와 동일 함수 사용).
- `refreshToken` 입력 maxLength 256 (refresh·logout) (A).
- 이메일 한도로 피해자 잠금 방지: 이메일 키 한도를 (emailHash, ip) 쌍 10회/15분으로 바꾸고, 이메일 단독 한도는 100회/15분으로 둠 (A).
- 배포 규칙: 웹과 BFF는 같은 origin으로 배포하지 않음(`X-Client` 보호 전제). 통합 PR 배포 메모와 CLAUDE.md 보안 절에 명시 (개발-1).
- CGNAT 공유 IP로 인한 오탐: 위협 목록 "완화".

### v1.6 추가 결정 (개발-3 D PR #59 확인 사항)
- 재확인 실패는 403 `INVALID_PASSWORD`(401은 웹이 세션 만료로 처리하므로 쓰지 않음).
- 재확인 한도는 성공·실패 모두 집계, changePassword·deleteAccount 공용 버킷 유지.
- 보안 이벤트 추가: `auth_password_changed`, `auth_logout_all`, `auth_account_deleted` (필드 `requestId`, `ip`, `userId`; 계정 삭제 후에도 userId만 남김).
- 계정 삭제는 즉시 하드 삭제 유지.
- `BFF_JWT_SECRET_PREVIOUS`가 현재 키와 같으면 기동 실패(설정 실수 방지).
- changePassword·logoutAll·deleteAccount 시 해당 사용자의 열린 SSE 연결을 그 인스턴스에서 즉시 종료 (D, A의 연결 레지스트리 사용; 통합 후 반영). 다른 인스턴스는 15분 수명으로 "완화".
- D 배포 이전 발급·미회전 리프레시 토큰이 Redis 사용자 인덱스에 없는 문제: 위협 목록 "완화"(idle 14일 만료 + 런북 전체 폐기 절차).

### v1.7 추가 결정 (리뷰-1 C·D 리뷰)
- `sessions_valid_after` 채택 (D): `users.sessions_valid_after timestamptz null` 마이그레이션. changePassword·logoutAll 시 `now()`(초 단위 절삭)로 갱신한 뒤 새 토큰 쌍 발급. 리프레시 회전·검증에서 세션(패밀리) 생성 시각이 이 값보다 이르면 거부, 액세스 토큰은 `iat`가 이 값보다 이르면 세션 생존 확인에서 401. 이로써 D 배포 전 세션 누락과 Redis 인덱스 경합이 "해결".
- Redis `revokeAllForUser`도 읽은 멤버만 `SREM`(또는 Lua)으로 고침 (D, 방어 중첩).
- 새 비밀번호가 현재 비밀번호와 같으면 거부 (D, 422 계열 기존 검증 에러 코드 사용).
- 통합 체크리스트(개발-1): 재확인 한도에 A의 Redis 리미터 주입, D의 SSE 레지스트리 연결, `ip` 필드 채움.
- 쿼터 tombstone 누적: 위협 목록 "완화"(사용자 레이트 리밋) + tombstone 정리 "후속".

### D — 계정 보호·침해 대응 (개발-3, `feat/t051-account`) — v1.1 신규
C PR을 올린 뒤 시작. 그 시점의 `feat/t051-security`에서 브랜치를 따고, A가 통합되면 리베이스. 통합 순서는 C → B → A → D.
- `RefreshTokenStore.revokeAllForUser(userId)`: memory/sql/redis 어댑터 모두. Redis는 사용자별 토큰 인덱스 set 유지.
- `auth.changePassword {currentPassword, newPassword}`: 현재 비밀번호 확인, 새 비밀번호 정책은 A와 동일(8–128). 성공 시 해당 사용자 리프레시 토큰 전부 폐기 후 새 토큰 쌍 발급. 사용자당 5회/15분 한도(A 모듈 사용).
- `auth.logoutAll`: 해당 사용자 리프레시 토큰 전부 폐기 + 쿠키 제거.
- `auth.deleteAccount {password}`: 비밀번호 재확인 → 리프레시 토큰 전부 폐기 → `users` 행 삭제(태스크·프로젝트는 FK cascade) → 쿠키 제거. 이후 기존 access token은 세션 생존 확인으로 401.
- JWT 키 회전: `BFF_JWT_SECRET_PREVIOUS`(선택) — 검증에만 쓰고 서명은 현재 키. 프로덕션 검증 규칙은 B와 동일(32바이트 이상).
- 웹 설정 화면: 비밀번호 변경, 모든 기기에서 로그아웃, 계정 삭제(확인 단계 포함).
- 문서 `docs/security/incident-response.md`: 시크릿 회전, 사용자 단위/전체 세션 폐기 절차, 의존성 긴급 패치, 로그에서 이벤트 찾는 법.
- 테스트: 비밀번호 변경·logoutAll 후 기존 리프레시 401, 계정 삭제 후 데이터 0건과 access token 401, 이전 키로 서명한 토큰 검증 통과·폐기 후 실패.

### 후속(이번 범위 밖, 최종 보고 위협 목록에 "후속"으로 기재)
- 이메일 인증·비밀번호 재설정(메일 인프라 없음), MFA, 유출 비밀번호 대조.
- 가입 응답으로 이메일 존재 여부 노출 — 가입 한도(5/시간/IP)로 완화, 이메일 인증 도입 시 해결.
- 다중 인스턴스용 Redis SyncBroker(현재 인메모리, 기능 이슈).
- WAF/CDN, 백업 암호화·보존 정책은 인프라 영역.

### 의존 관계
- A·B·C는 서로 기다리지 않고 시작한다. 겹치는 파일: `platform/config.ts`(A는 레이트 리밋 필드 추가, B는 검증 로직 — 서로 다른 블록), `trpc/init.ts`(A는 `RATE_LIMITED` 매핑, B는 `errorFormatter`), `bun.lock`(C만 의존성 변경; A·B는 새 패키지 추가 금지 — Redis 클라이언트는 기존 refresh 어댑터가 쓰는 것을 재사용).
- `getClientIp`는 A가 만들고 B는 쓰지 않는다.

## 완료 기준

- [ ] 위 빈틈 1–10이 모두 해소되고 항목별 테스트가 있다.
- [ ] `bun audit --prod --audit-level=high` 0건.
- [ ] typecheck·biome·lint:deps·web/bff 테스트·build 통과.
- [ ] 실제 BFF로 확인: 로그인 21번째 시도 429 + `Retry-After`, 다른 origin의 쿠키 POST 403, 101KB 바디 413, 응답에 보안 헤더 존재. 확인 결과를 main PR 본문에 적는다.
- [ ] 리뷰-1 최종 승인 후 main PR 링크를 팀 방에 공유. main 머지는 사용자 승인 후.

## 대화 기록

> **관리자**: 요구사항: 투데이 저장소(load28/tooday)의 보안을 보완한다. 기준은 일반적으로 유저 10만 명까지 커버하는 서비스다. [중략]

## 작업 로그

- 2026-11-28: v1.7 — sessions_valid_after 채택, Redis 폐기 경합 수정, 동일 비밀번호 거부, 통합 체크리스트.
- 2026-11-28: v1.6 — D 확인 사항 결정, 계정 이벤트 로그, 이전 키 동일 금지, 세션 폐기 시 SSE 종료.
- 2026-11-28: v1.5 — 이메일 HMAC 키 분리, refreshToken 길이 상한, (이메일,IP) 쌍 한도, 동일 origin 배포 금지.
- 2026-11-28: v1.4 — HMAC 이메일 키, login 비밀번호 1024 허용, logout 입력 생략 가능, IPv6 /64 묶음.
- 2026-11-28: v1.3 — 로그 위조 방지, 마이그레이션 타임아웃 분리, 로그인 CSRF, Retry-After 노출, GET 부작용 금지 테스트 추가.
- 2026-11-28: v1.2 — 웹 응답 토큰 제거, 프로덕션 DATABASE_URL 필수, SSE 최대 수명 15분, SSR 한도 처리 확정.
- 2026-11-28: v1.1 — 리뷰-1 질문 결정(Redis 폴백, XFF, 설정 경고, SSR 한도 예외), 보안 이벤트 로그·DB 가드·쿼터·action SHA 고정 추가, 단위 D(계정 보호·침해 대응) 신설.
- 2026-11-28: v1.0 — 점검(main `46f40d1`, `bun audit`), 스펙과 병렬 단위 A/B/C 확정.
