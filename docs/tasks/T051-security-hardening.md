# T051 — 보안 보완 (10만 사용자 기준)

- 상태: 진행중
- 생성: 2026-11-28
- 완료: -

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

- 2026-11-28: v1.0 — 점검(main `46f40d1`, `bun audit`), 스펙과 병렬 단위 A/B/C 확정.
