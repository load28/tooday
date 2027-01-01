# tooday

칸반 형태의 일정 관리 앱.

## Architecture

```
iOS·Android 앱 (WebView) ── apps/web (TanStack Start) ── apps/bff (Hono)
                                         └─────── packages/shared ──────┘

apps/design-guide ── 모바일 웹뷰용 디자인 프로토타입 (port 3001)
```

- **apps/web** — TanStack Start (Vite + Nitro). 네이티브 앱(Swift·Kotlin)의 WebView가 띄우는 웹 화면.
  BFF 주소는 실행 시 환경 변수로 정한다 — `BFF_PUBLIC_URL`(브라우저용), `BFF_INTERNAL_URL`(SSR용, 없으면 공개 주소).
  개발은 `VITE_BFF_URL` 또는 `http://localhost:3002`. 빌드 산출물(`.output/server/index.mjs`)은 Node로 실행한다.
- **apps/bff** — Hono + tRPC BFF (port 3002). httpOnly 쿠키(웹)와
  `Authorization: Bearer` 헤더(네이티브/웹뷰 브릿지) 이중 인증 지원.
  모든 데이터 API는 `/trpc` — 프라이빗(`auth.*`, `task.*`)은 `private, no-store`,
  공개(`pub.*`) 쿼리만 public Cache-Control로 HTTP 캐시를 탄다.
  클라이언트는 노배치(`httpLink`)가 기본.
  쓰기는 의도(intent) 기반 부분 업데이트(필드 단위 LWW — 409 없음), 기기 간
  수렴은 유저별 sync seq 커서(`task.changes`) + SSE 신호 채널(`/sync/events`)로
  한다 — 신호는 힌트, 커서가 진실.
  저장소는 PostgreSQL(pg 커넥션 풀) — 배포는 `DATABASE_URL` 필수, 개발·테스트는
  미설정 시 docker compose PostgreSQL(`bun run infra:up`)에 붙는다.
  접근은 Kysely(타입드 SQL + 다이얼렉트), 스키마 변경은 버전드 마이그레이션
  (`platform/db/migrations.ts`, 부팅 시 Kysely Migrator가 적용)로만 한다.
  스토어(포트) ↔ Kysely ↔ 다이얼렉트 계층 분리로 엔진 교체 시 코어 무변경.
  인증은 무상태 액세스 JWT(`hono/jwt`, `sid` 클레임) + 회전 리프레시 토큰 — 사용자를 확인하는 요청은
  서명·만료 검증 + 세션 라이브니스 체크 1회(유저 조회는 안 탐)로 즉시 무효화까지 얻는다.
  리프레시는 `RefreshTokenStore` 포트에 저장하고, 회전 시 idle 슬라이딩 + absolute 하드캡 +
  재사용 탐지(세션 무효화)를 건다. 로그아웃·재사용 탐지가 세션을 폐기하면 액세스도 즉시 무효.
  `REDIS_URL` 설정 시 Redis(라이브니스=EXISTS, 네이티브 TTL로 스윕 불필요), 미설정이면 DB
  테이블 — `DATABASE_URL`과 같은 opt-in이라 개발·테스트는 외부 의존성 0.
  다중 인스턴스(T052): `REDIS_URL`이 있으면 동기화 신호·세션 폐기·이어받은 연결(T382)의 알림을 Redis pub/sub(채널 `sync`)으로
  모든 인스턴스에 보낸다. 없으면 인메모리 브로커 — 단일 인스턴스 전용.
  자세한 설계는 [docs/authentication-architecture.md](docs/authentication-architecture.md).
- **apps/design-guide** — Toss 스타일 미니멀 디자인 가이드 / 화면 프로토타입.
  시간 뷰 (`/`), 프로젝트 보드 (`/projects`, `/projects/$id`), 태스크 상세
  (`/tasks/$id`), 디자인 토큰 카탈로그 (`/guide`).
- **packages/shared** — web ↔ bff 간 계약과 함께 쓰는 로그 규칙 공유 (TS 소스 직접 익스포트).

## Directory strategy

도메인 수직 슬라이스 + 헥사고날 라이트. 경계는 dependency-cruiser가 CI에서 강제한다
(`bun run lint:deps`).

검사 규칙은 루트 `.dependency-cruiser.cjs`에서 관리한다. `scripts/lint-deps.mjs`가
`apps/*`와 `packages/*`를 각각 검사하며, 경로 별칭은 각 대상의 `tsconfig.json`에서 읽는다.
새 앱이나 패키지도 별도 검사 설정 없이 포함되며, 각 대상에는 `tsconfig.json`이 필요하다.
규칙을 더하거나 바꾸면 `scripts/lint-deps.test.ts`의 표에 막을 것과 막지 않을 것을 함께 적는다.

```
apps/bff/src/
  contract.ts         # @tooday/bff 공개 진입점 — web이 받는 타입(AppRouter)만 재수출
  modules/<domain>/   # 도메인 수직 슬라이스 — 포트·어댑터·tRPC 라우터 코로케이션
                      #   (auth/, task/, user/, pub/ … 모듈 간 직접 import 금지)
  platform/           # 도메인 무관 인프라 — db/, config(설정은 주제마다 config/ 한 파일), errors, logging, http
                      #   (platform → modules 역참조 금지)
  trpc/               # tRPC 접착 코드 — init, context, cache + 라우터 조립(router.ts)

apps/web/src/
  routes/             # TanStack 파일 라우팅 — 배선만 (가드·리다이렉트·화면 연결)
  features/<feature>/ # 화면·폼·페이지 Store 등 기능 코드 (auth/, today/, tasks/, projects/, sync/)
                      #   feature 간 직접 import 금지 — 도메인 공용은 entities/,
                      #   도메인 무관은 shared/, 조립은 routes/
  entities/<domain>/  # 도메인 공용 모델·컬렉션·업무 액션 (task/) — FSD entities만
                      #   부분 채택 (docs/conventions/web-entities.md)
  app/                # 앱 셸 — BFF 통신, 문서 헤더와 설정, global.css
                      #   src 안에서는 routes/와 src 바로 아래의 조립 파일(router.tsx 등)만 가져온다
  styles/             # 스타일 계약 — tokens.stylex.ts(디자인 토큰), slots.stylex.ts
                      #   (조상→자손 전달 변수), text.styles.ts(타이포 스케일)
  shared/ui/          # 도메인 무관 디자인 시스템 프리미티브
                      # 의존 방향: routes → features → entities → shared, routes → app → shared (역방향 금지)

packages/shared/src/  # web ↔ bff 계약(도메인별 파일 — auth, user, project, task, sync, insights, pub, api, native-bridge)과
                      #   두 앱이 함께 쓰는 로그 규칙(log-record, request-id) + index 배럴
                      #   저장하거나 찾는 글자 칸은 text의 storableTextSchema로 시작한다
                      #   (id·날짜·시각은 fields의 형식 계약이 U+0000을 거부한다)
```

새 도메인 추가 시: `packages/shared/src/<domain>.ts`(스키마) →
`apps/bff/src/modules/<domain>/`(포트·어댑터·라우터, `trpc/router.ts`에 조립) →
`apps/web/src/features/<domain>/`(화면) → `routes/`에 배선.

## Stack

- Bun workspaces + Turborepo
- TypeScript, React 19, TanStack Router/Start
- TanStack DB: Task·Project·서버 집계·인증 사용자의 서버 캐시 / TanStack Store: 클라이언트 상태
- 서버 변경: DB 명령을 mutation으로 감싼 업무 액션(`useTaskAction`/`useAuthAction`). 서버 응답은 DB에 반영
- TanStack Query: DB 컬렉션 내부 조회·재조회 + 업무 액션의 실행 상태(mutation) / TanStack Form: 작성 중인 폼
- StyleX (빌드타임 원자 CSS) + Ark UI — 스타일은 컴포넌트 파일이나 옆
  `*.styles.ts`에 콜로케이션하고, 토큰은 `src/styles/*.stylex.ts`가 소유한다.
  override 승패는 레이어가 아니라 `stylex.props()` 인자 순서가 정한다 —
  규칙은 [docs/conventions/ui-styling.md](docs/conventions/ui-styling.md).
- Biome (lint + format)

## Scripts

루트에서 실행:

```bash
bun install        # 워크스페이스 설치
bun run dev        # web(3000)·bff(3002)·design-guide(3001) 개발 서버
bun run build      # 프로덕션 빌드
bun run typecheck  # 타입체크(scripts의 TypeScript와 모든 워크스페이스)
bun run test       # 전체 테스트
bun run lint       # Biome lint
bun run lint:deps  # dependency-cruiser 경계 검사
bun run check      # Biome lint + format 검사
bun run format     # Biome 포맷
```

### 로컬 인프라 (Docker)

실제 서버가 필요한 것(PostgreSQL, Redis)만 `docker-compose.yml`로 한 번에 관리한다.
BFF 개발 서버와 테스트는 PostgreSQL이 필요하므로 먼저 띄운다. Redis는 선택이다(없으면 DB 세션 + 인메모리).
`DATABASE_URL`이 없으면 개발 서버는 `tooday` DB에, `PG_TEST_URL`이 없으면 테스트는 `tooday_test` DB에
붙는다(테스트 DB는 없으면 만든다). `PG_TEST_URL`의 사용자는 슈퍼유저로 둔다. 테스트가 DB와 역할을
만들고 다른 계정의 연결을 끊기 때문이다. 테스트는 같은 비밀번호의 로그인 계정 `tooday_app_test`를 만들어
앱의 권한([database.md](docs/operations/database.md))으로 붙는다.

```bash
bun run infra:up     # postgres + redis 기동 (healthcheck 통과까지 대기)
bun run infra:down   # 중지 (데이터 볼륨은 유지)
bun run infra:logs   # 로그 팔로우
bun run infra:reset  # 중지 + 볼륨 삭제 (데이터 초기화)
```

여러 Pod 분산 환경(kind)과 AWS 배포(Argo CD·Terraform)는 [docs/operations/deployment.md](docs/operations/deployment.md).

다른 서버를 쓰거나 Redis를 붙이려면 `apps/bff/.env`에 `DATABASE_URL` / `REDIS_URL`을 넣는다
(`apps/bff/.env.example` 참고).

