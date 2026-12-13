# T155 — 규칙·동작과 어긋난 주석·문서 문장을 맞춤

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-13
- 완료: 2026-12-13

## 배경

주석과 문서 일부가 지금 규칙이나 코드 동작과 다른 것을 말한다. 읽는 사람은 문장을 믿고 따르므로 틀린 문장은 틀린 작업으로 이어진다.

- `docs/tasks/_template.md` 작업 로그 예시 "…검증했는지. 커밋 해시.": `docs/tasks/index.md` 규칙 4와
  `docs/conventions/git-commits.md`는 "커밋 해시는 문서에 기입하지 않는다"고 한다. 템플릿을 복사하면 규칙과 반대로 쓰게 된다.
- `CLAUDE.md` "완료 시 상태·커밋을 기입하고": 같은 규칙과 어긋난다. 규칙 4는 완료 시 완료일을 기입하고, 템플릿 머리에도 `완료:` 필드가 있다.
- `apps/bff/src/platform/db/job-lock.ts` `lockedJobRunner` 위 JSDoc 두 개: 옛 것("기본은 그대로 실행, 배포 환경에서는 `withJobLock`으로 감싼다")이
  남아 있다. `lockedJobRunner`는 언제나 `withJobLock`으로 감싸고, `apps/bff/src/index.ts`는 조건 없이 `lockedJobRunner(db)`를 쓴다.
- `apps/web/src/entities/task/server-cache.ts` `applyProject` 주석 "서버가 ID를 발급하므로": T066부터 클라이언트가 ID를 만든다
  (`apps/web/src/entities/task/commands.ts` `createProject`의 `input.id ?? crypto.randomUUID()`, `packages/shared/src/task.ts`의
  `id: v.optional(clientIdSchema)`). 응답 뒤에 원본에 넣는 이유는 프로젝트 생성을 낙관적으로 반영하지 않기 때문이다.
- `docs/conventions/web-cache-policy.md` "Task·Project 생성은 서버 ID를 받은 뒤 반영한다": 같은 이유로 틀렸다. `createTask`·`createProject`는
  모두 서버 응답을 받은 뒤 `confirmTask`·`applyProject`로 반영한다.

## 작업 내용

위 다섯 문장만 지금 규칙·동작에 맞게 고치거나 지운다. 새 주석은 추가하지 않는다.

바뀌지 않는 것: 코드 동작, API, 화면.

## 완료 기준

- [x] 고친 문장이 지금 규칙·코드 동작과 맞는다
- [x] 과거 태스크 기록(`docs/tasks/T*.md`) 밖에서 `서버 ID`, `서버가 ID를 발급`, `커밋 해시.`, `상태·커밋`이 0줄
- [x] biome, bff·web tsc, lint:deps 통과

## 대화 기록

> **사용자**: 좋아 계속하고싶어 이번엔 리퍅토링이 아니라 기존 기능의 성능 개선 또는 문제해결 그리고 사람 인지부하 고려된 코드 그리고 가독성과 확장성을 고려하도록 갸선하고싶다. 리팩토링이 아님 화면의 기능 변경은 없고 내부 동작이 달라져도됨 이때 작업 원칙과 코드 작성원칙은 리팩토링과 같음 내가 멈추라고 할때까지하자
>
> [중략]
>
> **사용자**: 멈춘 회차를
> 계속해보자 멈추는건 내가 지시하겠음

## 작업 로그

- 2026-12-13: 아키텍처 설계(38회차). 초안 diff를 origin/main 7f5e1d5에 `git apply --check`로 확인했다.
- 2026-12-13: 구현. 초안 diff를 그대로 적용했다. 고친 문장을 각 코드(`index.ts`의 `lockedJobRunner(db)`, `commands.ts`의 `createTask`·`createProject`)와
  대조했고, 낡은 문장 검사는 base에서 4줄이 걸리고 수정본에서 0줄이다. biome, bff·web tsc, lint:deps로 검증했다.
