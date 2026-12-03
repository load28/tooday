# T054 — 사용 라이브러리 전부 최신화

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-03
- 완료: 2026-12-03

## 배경

`bun outdated -r` 기준 web·bff·shared·design-guide·루트 도구에 업데이트가 쌓였다.
마이너·패치 약 40개와 메이저급 업데이트가 함께 있다.

- 메이저급: TypeScript 7, Vitest 5, framer-motion 14, lucide-react 1.x, jsdom 31,
  dependency-cruiser 18, kysely 0.29, PGlite 0.6, `@types/node` 26,
  TanStack DB(`@tanstack/react-db` 1.0-rc, `@tanstack/query-db-collection` 1.5), nitro rc.
- TanStack·Biome 등 정확 버전으로 핀한 패키지는 핀 정책을 유지한 채 최신 정확 버전으로 올린다.

## 작업 내용

- 모든 워크스페이스 의존성을 latest로 올린다. 정확 핀은 정확 핀으로, caret은 caret으로 유지한다.
- 메이저 업데이트로 깨지는 코드·설정은 함께 고친다.
- 루트 `overrides`도 최신 보안 버전으로 맞춘다.

### 메이저 업데이트로 바꾼 코드

- **kysely 0.29** — 마이그레이션 API가 `kysely/migration`으로 옮겨졌다. `migrate.ts`·`migrations.ts` import를 바꾼다.
  `kysely-pglite`(최신 0.6.1)는 루트 `kysely`에서 `Migrator`를 import해 0.29에서 로드가 깨진다.
  kysely 0.29 내장 `PGliteDialect`로 교체하고 `kysely-pglite`를 제거한다.
- **TanStack DB 1.0-rc** —
  - `transaction.isPersisted.promise` → `transaction.when('settled')`.
  - 동기화 `params.markError` → `params.fail`.
  - `begin({ immediate })`가 없어졌다. 1.0은 낙관적 트랜잭션이 저장 중이면 동기화 커밋을 그 트랜잭션이
    끝날 때 함께 보이게 한다. 그래서 `immediate` 인자를 지운다. `mutationFn` 안의 `applyTask`는 기다리지 않는다
    (기다리면 커밋 영수증과 트랜잭션이 서로를 기다려 멈춘다).
  - `useLiveSuspenseQuery`가 준비 안 된 조회를 만나면 먼저 suspend한다. SSR 하이드레이션 데이터로 채운
    조회(`initial.scopes`, 프로젝트 시드)를 캐시 생성 시 `preload()`해 첫 렌더에 준비시킨다.
- **Biome 2.6** — `biome migrate`(`recommended` → `preset`), 포매터·import 정렬 자동 수정.
  새 규칙 `noComponentHookFactories`: 테스트의 정적 컴포넌트(`Selection`)는 모듈 수준으로 올리고,
  테스트별 캐시를 쓰는 일회성 컴포넌트는 사유를 단 `biome-ignore`로 둔다.
- **루트 overrides** — 전이 의존성 보안 하한이므로 메이저를 넘기지 않는다.
  nanoid 3.3.20, js-yaml 4.3.2, undici 7.30.3으로 같은 메이저 최신에 맞춘다.

### 남긴 것 — TypeScript 6.0.3

- 7.0.2: dependency-cruiser 18이 `>=2 <7.0.0 || >=7.1.0 <8`만 지원해 `lint:deps`가 tsconfig를 못 읽는다.
- 7.1.0-beta·7.1.0-dev.20261202.1: `lint:deps`는 통과하지만 web의 `useLiveSuspenseQuery` 결과가
  `never`로 추론돼 타입 오류 33건. 같은 코드가 6.0.3·7.0.2에서는 0건이라 7.1 회귀로 본다.
- 사용자 결정으로 6.0.3을 유지한다. 7.1 정식판이 나오면 다시 올린다.

## 완료 기준

- [x] `bun outdated -r`에 남은 항목이 없거나, 남긴 이유가 이 문서에 적혀 있다 (TypeScript 7만 남김, 아래 참고)
- [x] `bun run typecheck` / `bun run check` / `bun run lint:deps` / `bun run test` 통과

## 대화 기록

> **사용자**: 사용하는 라이브러리들을 최신화하자
>
> **Claude**: (질문) 라이브러리 최신화 범위를 어디까지 할까요? 안전한 업데이트(마이너·패치)는 약 40개입니다. 깨질 수 있는 메이저급 업데이트는 TypeScript 7, Vitest 5, framer-motion 14, lucide-react 1.x, jsdom 31, dependency-cruiser 18, kysely 0.29, PGlite 0.6, TanStack DB 1.0-rc, nitro rc입니다. / 지금 main에 커밋하지 않은 문서 정합 작업(T053)이 있습니다. 라이브러리 업데이트는 어떻게 진행할까요?
>
> **사용자**: 전부 최신 / 기존것 커밋하고 바로 작업하자 지금 브랜치에서

> **Claude**: (진행 중 질문) TypeScript 최신 정식판(7.0.2)과 의존성 경계 검사 도구(dependency-cruiser 18)가 서로 맞지 않습니다. 이 도구는 TypeScript 6 이하 또는 7.1 이상만 지원하고, 7.1은 아직 베타입니다. 7.0.2로 올리면 `bun run lint:deps`가 경로 별칭을 못 읽어 실패합니다. 어떻게 할까요?
>
> **사용자**: TypeScript 7.1 베타
>
> **Claude**: (진행 중 질문) TypeScript 7.1 베타(최신 개발판 포함)에서는 의존성 검사가 통과합니다. 대신 화면이 읽는 로컬 DB 조회 결과 타입이 `never`로 추론돼 타입 오류가 33건 납니다. 같은 코드가 6.0.3과 7.0.2에서는 오류 0건이라 7.1 베타 쪽 회귀로 보입니다. 어떻게 할까요?
>
> **사용자**: TypeScript 6.0.3 (Recommended)

## 작업 로그

- 2026-12-03: 태스크 생성.
- 2026-12-03: 전 워크스페이스 의존성을 latest로 올리고(TypeScript 제외) 메이저 변경을 반영한다.
  검증: `bun run typecheck` 4/4, `bun run check` 통과, `bun run lint:deps` 4개 워크스페이스 위반 0,
  `bun run test` — web 128 pass, bff 465 pass / 26 skip(PostgreSQL·Redis 통합 테스트, 로컬 Docker 미기동) / 0 fail, shared 19 pass.
