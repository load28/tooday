# T153 — 공유 설계 문서의 코드 위치를 지금 코드와 맞춤

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-13
- 완료: 2026-12-13

## 배경

CLAUDE.md 인덱스는 `docs/task-sharing-architecture.md`를 "지금 동기화 원리"를 설명하는 문서로 가리킨다.
그런데 이 문서가 적은 코드 위치 일부가 지금 코드에 없거나 다른 것을 가리킨다.

- 19행 잠금 위치 `withUserSyncSeq`: 잠금은 T149부터 `withUserSyncLock`(`apps/bff/src/platform/db/sync.ts:20`)이 잡는다.
  `withUserSyncSeq`는 이를 감싸 seq를 하나 발급해 넘기는 함수다.
- 20행 `schema.ts:52`: 줄이 밀려 52행은 `TasksTable` 중간이다. `sync_seq`는 `TasksTable`·`ProjectsTable`에 있다.
- 21행 `adapters/sql.ts`: 어느 모듈의 어댑터인지 드러나지 않는다. `changesSince`는 `modules/task/adapters/sql.ts`에 있다.
- 22행·47행 `use-task-sync.ts` `applyDelta`: 파일도 함수도 없다. 델타 적용은 `apps/web/src/entities/task/server-cache.ts`의
  `applyTaskChanges`·`applyProjectChanges`가 한다(deleted면 remove, 아니면 upsert).
- 117·127~128행 제안 이름 `withConversationSyncSeq` = `withUserSyncSeq` 복제: 복제할 대상은 scope 잠금이므로
  `withConversationSyncLock` = `withUserSyncLock`이 맞다.

## 작업 내용

이 문서의 코드 위치와 이름만 지금 코드의 파일+심볼로 고친다. 줄 번호는 쓰지 않는다. 설계 내용(판정 규칙, scope 논의)은 그대로 둔다.

바뀌지 않는 것: 코드, API, 화면.

## 완료 기준

- [x] 문서가 가리키는 파일과 심볼이 지금 코드에 모두 있다
- [x] 문서에 `applyDelta`, `use-task-sync`, `withUserSyncSeq`, `schema.ts:<줄번호>`가 남지 않는다

## 대화 기록

> **사용자**: 좋아 계속하고싶어 이번엔 리퍅토링이 아니라 기존 기능의 성능 개선 또는 문제해결 그리고 사람 인지부하 고려된 코드 그리고 가독성과 확장성을 고려하도록 갸선하고싶다. 리팩토링이 아님 화면의 기능 변경은 없고 내부 동작이 달라져도됨 이때 작업 원칙과 코드 작성원칙은 리팩토링과 같음 내가 멈추라고 할때까지하자
>
> [중략]
>
> **사용자**: 주간한고 70프로까지 회차를 진행하자

## 작업 로그

- 2026-12-13: 아키텍처 설계(37회차). 초안 diff를 origin/main 8895734에 `git apply --check`로 확인했다.
- 2026-12-13: 구현. 초안 diff를 그대로 적용했다. 참조한 심볼을 grep으로 각 파일에서 확인했고, 낡은 이름 검사는 base에서 6줄이
  걸리고 수정본에서 0줄이다.
