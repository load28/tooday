# T123 — 델타의 태스크 변경을 원본에 한 번에 반영

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-12
- 완료: 2026-12-12

## 배경

`apps/web/src/entities/task/server-cache.ts`의 `pull`이 델타의 태스크 변경을 하나씩 반영한다(191행).

```ts
for (const change of delta.tasks) await applyChange(change);
```

`applyChange`(138행)는 변경 하나마다 `applyTasks([task])`나 `removeTask`(125행)를 불러
원본 컬렉션에 sync 트랜잭션을 하나씩 `begin`·`commit`한다. 변경이 N개면 commit이 N번이고,
원본을 구독하는 live query와 화면이 그만큼 다시 계산하고 그 사이의 반쯤 반영된 상태를 본다.
다른 기기에서 여러 개를 바꾼 뒤 이 기기가 델타를 받을 때 그렇다.

`@tanstack/db` 1.0.0-rc.1.7 `dist/esm/types.d.ts`의 `SyncConfig.sync`에서 `begin`은 sync 트랜잭션을 열고
`write`들은 `commit`에서 함께 반영된다. 같은 패키지의 `skills/db-core/custom-adapter/SKILL.md`도
여러 행을 `begin` → `write` 반복 → `commit` 한 번으로 넣는다. 이 파일의 `applyTasks`·`resync`·`prune`도 이미 그렇게 한다.

측정: 테스트에서 삭제 2개(t2, t3)와 수정 2개(t1, t4)가 든 델타를 받을 때, `tasks.subscribeChanges`(`includeInitialState: true`로 구독한 뒤
초기 묶음은 비움)로 받은 변경 묶음이 지금은 `[['update:t1'], ['delete:t2'], ['delete:t3'], ['update:t4']]`(4번),
바꾼 뒤 `[['delete:t2', 'delete:t3'], ['update:t1', 'update:t4']]`(2번)이다. 기본 구독은 구독 전부터 있던 키의 삭제를 알려주지 않아
초기 상태를 포함해 구독한다.

## 작업 내용

- `removeTask(id, version)`을 `removeTasks(refs: readonly { id: string; version: number }[])`로 바꾼다.
  버전이 더 새로운 것만 골라 `versions`에 기억하고(tombstone), 원본에 있는 키만 한 트랜잭션에서 지운다.
- `applyChange(change)`를 `applyTaskChanges(changes: readonly TaskChange[])`로 바꾼다.
  삭제는 `removeTasks` 한 번, 나머지는 받아 둔 키이거나 보고 있는 범위의 것만 `applyTasks` 한 번으로 넘긴다.
  델타 하나의 태스크 commit이 변경 수만큼에서 최대 둘(삭제, 반영)로 준다.
- `pull`은 `await applyTaskChanges(delta.tasks)` 한 줄로, 업무 액션의 `removeTask`는
  `removeTasks([{ id, version: Number.POSITIVE_INFINITY }])`로 부른다.

바뀌지 않는 것:

- 서버 델타는 태스크 id마다 지금 행 하나다(`changesSince`가 행을 그대로 돌려준다). 삭제와 반영은 서로 다른 id라
  둘의 순서를 나눠도 결과가 같다. id가 겹쳐도 `versions` 비교가 낮은 버전을 버린다.
- 버전 비교, tombstone 기억, 범위 밖 변경 무시 규칙은 그대로다.

건드리지 않는 것:

- 델타의 프로젝트 변경도 하나씩 commit한다. 같은 문제지만 다음 단계로 둔다.

## 완료 기준

- [x] 델타의 태스크 삭제와 반영이 각각 한 번에 원본에 들어간다는 테스트(바꾸기 전 코드, 삭제나 반영을 하나씩 commit하는 코드에서 실패)
- [x] 기존 `server-cache.test.ts` 전부 통과
- [x] CI의 web typecheck, `biome check`, `lint:deps`, web 전체 테스트 통과

## 대화 기록

> **사용자**: 좋아 계속하고싶어 이번엔 리퍅토링이 아니라 기존 기능의 성능 개선 또는 문제해결 그리고 사람 인지부하 고려된 코드 그리고 가독성과 확장성을 고려하도록 갸선하고싶다. 리팩토링이 아님 화면의 기능 변경은 없고 내부 동작이 달라져도됨 이때 작업 원칙과 코드 작성원칙은 리팩토링과 같음 내가 멈추라고 할때까지하자
>
> **Claude**: 좋아요, 22회차부터는 개선 회차로 이어갈게요.
>
> - **목표:** 기존 기능의 성능 개선이나 문제 해결, 그리고 읽기 쉽고 확장하기 쉬운 코드예요.
> - **경계:** 화면에서 보이는 기능은 그대로 두고, 내부 동작은 바뀌어도 돼요.
> - **원칙과 절차:** 리팩토링 회차와 같아요. 설계, 개발, 리뷰 세션을 따로 두고 PR 2개씩, 지적 없고 CI 초록이면 자동 머지해요.

## 작업 로그

- 2026-12-12: 델타의 태스크 변경을 삭제 한 번, 반영 한 번의 sync 트랜잭션으로 묶었다.
  검증: web tsc, `biome check`, `lint:deps`, web 전체 테스트 통과.
- 2026-12-12: 리뷰 반영. 새 테스트를 삭제와 반영이 함께 든 델타로 바꿔 두 묶음을 모두 확인한다.
  삭제를 하나씩 commit하는 코드에서도 실패한다. 검증: web tsc, `biome check`, `lint:deps`, web 전체 테스트 통과.
- 2026-12-12: 재리뷰 반영. 반영 쪽에도 수정을 두 개(t1, t4) 넣어 반영을 하나씩 commit하는 코드에서도 실패하게 한다.
  검증: web tsc, `biome check`, `lint:deps`, web 전체 테스트 통과.
