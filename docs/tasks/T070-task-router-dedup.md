# T070 — task 라우터 중복 정리 (동작 불변)

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-06
- 완료: 2026-12-06

## 배경

`apps/bff/src/modules/task/router.ts`에 같은 코드가 반복된다.

- 프로젝트 소유 검사 3회: `create`(projectId !== null), `update`(patch.projectId가 string),
  `project` 쿼리. 모두 `projects.findById` → 없으면 `DomainError(PROJECT_NOT_FOUND)`.
- 저장 성공 뒤 `sync.notify(ctx.userId)` 4회: `create`·`update`·`delete`·`createProject`.

라우터 단위 테스트가 없어 리팩터 전에 동작을 고정할 수단도 없다.

## 작업 내용

1. 동작 고정 테스트 `apps/bff/src/modules/task/router.test.ts`를 먼저 추가한다 — memory 어댑터와
   `InMemorySyncBroker`로 라우터를 만들고 `createCaller`로 호출, notify는 스파이로 검증한다.
2. 라우터 내부 헬퍼(`requireOwnedProject`로 프로젝트 소유 검사, `notifyChanged`로 저장 성공 뒤 notify)로 중복을 제거한다.
   공개 API(라우터 키·입출력 타입·에러 코드·notify 시점=저장 성공 뒤)는 그대로 둔다.
   새 파일·추상화는 만들지 않는다(과한 일반화 기각).

## 완료 기준

- [x] router.test.ts가 리팩터 전·후 모두 통과
- [x] 루트 `bun run test`, `bun run typecheck`, `bun run check`, `bun run lint:deps` 통과

## 대화 기록

> **사용자**: 지수 1라운드 계획 A: router.ts 프로젝트 소유 검사·sync.notify 반복 정리, router.test.ts 동작 고정 테스트 먼저

## 작업 로그

- 2026-12-06: router.test.ts(13 케이스)를 추가해 리팩터 전 코드에서 통과를 확인했다.
- 2026-12-06: 라우터 내부 헬퍼 `requireOwnedProject`(소유 검사 3회)·`notifyChanged`(저장 성공 뒤 notify 4회)로
  중복을 제거했다. 루트 `bun run test`(bff 522 pass, 4/4 tasks), `bun run typecheck`, `bun run check`,
  `bun run lint:deps` 모두 통과.
