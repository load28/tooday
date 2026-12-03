# T053 — README·docs를 현재 코드와 정합

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-11-04
- 완료: 2026-11-04

## 배경

T043·T048·T049 이후 문서 일부가 코드와 어긋났다.

- `docs/conventions/web-entities.md:30,56` — T048에서 삭제한
  `shared/command-execution-store.ts`를 아직 책임 표와 이름 설명에 적고 있다.
  실제 자리는 `apps/web/src/shared/command-mutation.ts`(`useCommandMutation`)다.
- T049에서 추가한 `apps/web/src/features/sync/`(`SyncErrorNotice`)가 README feature 목록과
  web-entities 책임 표에 없다.
- `README.md:17`, `docs/authentication-architecture.md:200` — T043에서 `user.*` tRPC 라우터가
  없어졌는데(`apps/bff/src/trpc/router.ts`는 `pub`·`auth`·`task`만 조립) 프라이빗
  네임스페이스로 `user.*`를 적고 있다.
- `README.md` 디렉토리 전략 — bff 모듈 목록에 `task/`가, shared 계약 파일 목록에 `task`·`pub`가 없다.
- `README.md` Scripts — `bun run dev`는 `turbo run dev`로 web·bff·design-guide를 함께 띄우는데
  "apps/web 개발 서버"로 적혀 있고, `test`·`lint`·`lint:deps` 스크립트가 빠져 있다.

`docs/conventions/web-cache-policy.md`는 T048·T049 커밋에서 함께 갱신돼 코드와 일치한다.

## 작업 내용

문서(.md)만 고친다. 소스 코드는 건드리지 않는다.

- web-entities.md: `command-execution-store` 항목을 `command-mutation.ts`로 교체, `features/sync` 행 추가.
- README.md: tRPC 네임스페이스, bff 모듈·shared 계약·web feature 목록, Scripts 갱신.
- authentication-architecture.md: 캐시 정책 표의 `user.*`를 `task.*`로 교체.

## 완료 기준

- [x] 위 어긋남이 모두 해소됨
- [x] 소스 코드 무변경 (`git diff --stat`에 .md만)

## 대화 기록

> **사용자** (Orca 코디네이터 브리프): [중략 — Orca CLI 사용 안내]
>
> [테스트 A — 문서 업데이트]
> 대상: /Users/seominyong/Downloads/source/tooday (메인 워크트리, main 브랜치)
> 할 일: README.md와 docs/ 아래 문서가 현재 코드와 어긋난 부분을 찾아 갱신한다. 특히 최근 커밋(T048 action mutations, T049 sync failure notice) 이후 문서에 반영되지 않은 내용을 우선 확인한다.
> 제약:
> - CLAUDE.md 규칙대로 docs/tasks/_template.md를 복사해 태스크 파일을 먼저 만들고 docs/tasks/index.md 표를 갱신한다.
> - 문서(.md)만 수정한다. 소스 코드는 수정하지 않는다.
> - 커밋·푸시·브랜치 생성은 하지 않는다 (코디네이터가 사용자 승인 후 처리).
> - 같은 워크트리에서 보안 검사 워커가 읽기 전용으로 동시에 작업 중이다.
> 완료 증거: 수정한 파일 목록, 파일별 변경 요지, git diff --stat 결과를 worker_done으로 보고한다. 갱신할 것이 없으면 그 근거를 보고한다.

## 작업 로그

- 2026-11-04: README.md, docs/conventions/web-entities.md, docs/authentication-architecture.md 갱신.
  문서만 변경해 lint/typecheck 대상 없음. 커밋은 코디네이터가 사용자 승인 후 처리한다.
