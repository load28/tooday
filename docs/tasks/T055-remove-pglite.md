# T055 — PGlite 제거, 개발·테스트도 실제 PostgreSQL로

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-03
- 완료: 2026-12-03

## 배경

BFF는 `DATABASE_URL`이 없으면 임베디드 PGlite(WASM Postgres)로 뜬다.
개발 서버는 `.data/pglite`, 테스트는 `memory://` 인스턴스를 쓴다.

- `apps/bff/src/index.ts:30` — `DATABASE_URL` 유무로 Postgres/PGlite 선택.
- `apps/bff/src/platform/db/testing.ts` — `testDatabase()`는 PGlite, `testPostgresDatabase()`는 `PG_TEST_URL`이 있을 때만.
- `apps/bff/src/modules/task/adapters/adapters.test.ts:324` — PGlite는 연결이 하나라 동시성 계약을
  검증하지 못해 실제 Postgres가 있을 때만 경합 테스트를 등록한다.

사용자는 개발·테스트도 프로덕션과 같은 실제 PostgreSQL로 돌리기로 했다.

## 작업 내용

- PGlite 코드·의존성(`@electric-sql/pglite`)·설정(`BFF_PGLITE_DIR`)을 제거한다.
- **개발**: `DATABASE_URL`이 없으면 docker compose PostgreSQL(`postgres://tooday:tooday@127.0.0.1:5432/tooday`)을
  기본값으로 쓴다. 프로덕션은 지금처럼 필수다.
- **테스트**: `PG_TEST_URL`이 없으면 docker compose PostgreSQL의 `tooday_test` DB를 기본값으로 쓴다.
  DB가 없으면 만들고, 서버에 붙지 못하면 skip하지 않고 실패한다(`bun run infra:up` 안내).
  테스트 DB 헬퍼를 `testDatabase()` 하나로 합친다.
- 문서(README, `.env.example`, docker-compose 주석, verify 스킬, CI 스크립트 주석)를 갱신한다.
- 태스크 어댑터 계약 테스트의 `concurrent` 플래그를 없앤다. 남은 구현(메모리, Postgres 풀)이 모두 동시 실행이라
  경합 테스트를 항상 등록한다.
- `apps/bff/bunfig.toml`(테스트 타임아웃 30초)을 지운다. PGlite 첫 부팅 때문이었고, 기본 5초로 전부 통과한다.
- `.gitignore`의 `**/.data`는 남긴다. 예전 PGlite 데이터 디렉토리가 커밋되지 않게 한다.

## 완료 기준

- [x] 저장소에 PGlite 참조가 남지 않는다 (완료된 태스크 문서, 커밋 컨벤션의 과거 예시, `.gitignore`의 예전 데이터 디렉토리 주석 제외)
- [x] `bun run typecheck` / `bun run check` / `bun run lint:deps` 통과
- [x] Docker PostgreSQL을 띄운 상태에서 `bun run test` 통과

## 대화 기록

> **사용자**: 그리고 나 피지라이트가 기존에 쓰고있었는데 이제 이거 없애고 싶어
>
> **Claude**: (질문 — 사용자가 거절) PGlite를 없애면 BFF 테스트 대부분(현재 약 465개 중 DB를 쓰는 것)이 실제 PostgreSQL을 필요로 합니다. 테스트용 PostgreSQL 주소(PG_TEST_URL)가 없을 때 어떻게 할까요? / 개발 서버(`bun run dev`)에서 DATABASE_URL이 없을 때는 어떻게 할까요?
>
> **Claude**: PGlite 제거는 아직 시작하지 않았습니다. 파일도 바꾸지 않았습니다. PGlite를 빼면 두 가지 동작을 정해야 합니다. [중략] 원하시면 제 추천안으로 바로 진행하겠습니다. 추천안은 두 경우 모두 Docker PostgreSQL을 기본값으로 쓰고, PostgreSQL이 없으면 테스트를 실패시키는 것입니다.
>
> **사용자**: 자그럼 피지라이트릉 왜쓰는거임?
>
> **Claude**: PGlite는 **PostgreSQL을 따로 설치하거나 띄우지 않아도** BFF 개발 서버와 테스트가 돌게 하려고 씁니다. 프로덕션에서는 쓰지 않습니다. [중략]
>
> **사용자**: 걍 실제 도ㅓ로 돌리는게 맞을듯 없애자

## 작업 로그

- 2026-12-03: 태스크 생성.
- 2026-12-03: PGlite 제거. 검증: `bun run typecheck` 4/4, `bun run check`, `bun run lint:deps` 위반 0,
  `bun run test` — bff 468 pass / 24 skip(Redis) / 0 fail.
  `scripts/ci/bff-test-no-skip.sh`(로컬 docker PG·Redis) — 492 pass / 0 skip / 0 fail.
  닫힌 포트로 `PG_TEST_URL`을 주면 skip 없이 `infra:up` 안내와 함께 실패함을 확인.
