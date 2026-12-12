# T124 — 델타의 프로젝트 변경을 원본에 한 번에 반영

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-12
- 완료: 2026-12-12

## 배경

`apps/web/src/entities/task/server-cache.ts`의 `pull`이 델타의 프로젝트 변경을 하나씩 반영한다(198~211행).
삭제는 변경마다 `projectSink.begin`·`commit`을, 나머지는 변경마다 `applyProjects([project], syncSeq)`를 부른다.
변경이 N개면 프로젝트 원본에 commit이 N번이고, 구독하는 live query와 화면이 그만큼 다시 계산하며 반쯤 반영된 상태를 본다.
T123에서 태스크 변경을 같은 방식으로 묶었고, 프로젝트 쪽은 다음 단계로 남겨 두었다.

`@tanstack/db` 1.0.0-rc.1.7 `dist/esm/types.d.ts`의 `SyncConfig.sync`에서 `begin`은 sync 트랜잭션을 열고
`write`들은 `commit`에서 함께 반영된다. 같은 패키지의 `skills/db-core/custom-adapter/SKILL.md`도
여러 행을 `begin` → `write` 반복 → `commit` 한 번으로 넣는다.

측정: 테스트에서 삭제 2개(p2, p3)와 수정 2개(p1, p4)가 든 델타를 받을 때, `projects.subscribeChanges`
(`includeInitialState: true`로 구독한 뒤 초기 묶음은 비움)로 받은 변경 묶음이 지금은
`[['update:p1'], ['delete:p2'], ['delete:p3'], ['update:p4']]`(4번), 바꾼 뒤 `[['delete:p2', 'delete:p3'], ['update:p1', 'update:p4']]`(2번)이다.

## 작업 내용

- `removeProjects(refs: readonly { id: string }[], seq: number)`를 만든다. `seq`가 `projectSeqs`보다 새로운 것만 골라 기억하고(tombstone),
  원본에 있는 키만 한 트랜잭션에서 지운다.
- `applyProjectChanges(changes: readonly ProjectChange[], seq: number)`를 만든다. 삭제는 `removeProjects` 한 번,
  나머지는 `syncSeq`·`deleted`를 떼어 `applyProjects` 한 번으로 넘긴다.
- `pull`은 `await applyProjectChanges(delta.projects, delta.cursor)` 한 줄로 부른다.

바뀌지 않는 것:

- 델타는 `delta.cursor` 시점의 일관된 스냅샷이다(`SqlTaskSyncReader.changes`가 REPEATABLE READ로 읽어 모든 행의 `syncSeq` ≤ `cursor`).
  스냅샷 경로가 `snapshot.cursor`로 기록하듯 델타도 `cursor`로 기록한다. 나중에 오는 더 오래된 스냅샷이나 델타는 그대로 버려진다.
- 델타는 프로젝트 id마다 행 하나다. 삭제와 반영은 서로 다른 id라 둘의 순서를 나눠도 결과가 같다.

건드리지 않는 것:

- `applyProjects`, 스냅샷 경로, 태스크 변경 반영.

## 완료 기준

- [x] 델타의 프로젝트 삭제와 반영이 각각 한 번에 원본에 들어간다는 테스트(바꾸기 전 코드, 삭제나 반영 중 하나만 묶은 코드에서 실패)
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

- 2026-12-12: 델타의 프로젝트 변경을 삭제 한 번, 반영 한 번의 sync 트랜잭션으로 묶었다.
  검증: web tsc, `biome check`, `lint:deps`, web 전체 테스트 통과.
