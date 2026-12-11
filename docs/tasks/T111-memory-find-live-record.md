# T111 — 메모리 어댑터의 '살아 있는 자기 레코드' 조회를 한 곳으로

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-11
- 완료: 2026-12-11

## 배경

`apps/bff/src/modules/task/adapters/memory.ts`에서 id로 레코드 하나를 찾는 네 곳이 같은 규칙을 한 벌씩 갖고 있다.
"`byId`에 있고, 그 유저 것이고, 삭제되지 않았다"이다.

- `InMemoryProjectStore.findById`, `InMemoryTaskStore.findById`: `record && record.userId === userId && !record.deleted ? … : null`
- `InMemoryTaskStore.update`, `remove`: `if (!record || record.userId !== userId || record.deleted) return …`

SQL 어댑터의 같은 네 메서드는 모두 `where user_id = ? and id = ? and deleted_at is null`로 같은 규칙을 쓴다.
메모리 쪽은 앞의 둘과 뒤의 둘이 서로 뒤집은 모양이라 한 곳만 고쳐도 눈에 띄지 않는다.

지금 테스트는 삭제된 태스크의 `update`를 확인하지 않는다. 메모리 `update`에서 `record.deleted` 조건을 빼거나
SQL `update`에서 `deleted_at is null`을 빼도 기존 테스트는 모두 통과한다.

## 작업 내용

- `lastPosition` 아래, `assertBelowQuota` 위에 모듈 함수를 둔다.
  `findLiveRecord<T extends { userId: string; deleted: boolean }>(byId: ReadonlyMap<string, T>, { userId, id }: { userId: string; id: string }): T | undefined`.
  본문은 `byId.get(id)` 한 번과 `record && record.userId === userId && !record.deleted ? record : undefined`이다.
- 네 메서드는 `const record = findLiveRecord(this.byId, { userId, id });`로 찾는다.
  `findById` 둘은 `record ? toProject(record) : null` / `record ? toTask(record) : null`, `update`는 `if (!record) return null;`, `remove`는 `if (!record) return false;`.
- `adapters.test.ts`에 두 구현(memory, sql) 공통 테스트 1건을 더한다. "삭제된 태스크의 update는 null을 반환한다".

바뀌지 않는 것:

- 조건은 같다. `update`·`remove`의 `!record || record.userId !== userId || record.deleted`는 `findById`의 조건을 드모르간 법칙으로 뒤집은 것이다.
- `update`와 `remove`는 전과 같이 `Map`에 들어 있는 바로 그 레코드 객체를 고친다. `findLiveRecord`는 `get`이 준 객체를 복사하지 않고 그대로 돌려준다.
- 다른 조회(`listByUser`, `listRange` 등)의 필터와 `create`의 재시도 확인(`this.byId.get(id)`, 소유자가 다르면 에러)은 규칙이 달라 건드리지 않는다.

근거:

- MDN `Map.prototype.get()`: "returns the value corresponding to the key in this `Map`, or `undefined` if there is none. Object values are returned as the same reference that was originally stored, not as a copy, so mutations to the returned object will be reflected anywhere that reference is held, including inside the `Map`."
  https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Map/get

## 완료 기준

- [x] '살아 있는 자기 레코드' 조건이 `memory.ts`에 한 번만 있다
- [x] 새 테스트가 바꾸기 전 코드에서도 memory·sql 모두 통과한다 (아키텍처 설계에서 확인)
- [x] CI의 bff typecheck, `biome check`, `lint:deps`, bff 전체 테스트 통과

## 대화 기록

> **사용자**: 주간한도 30프로까지 다시 진행해보자
>
> **Claude**: 주간 사용량이 26%라 16회차를 시작했어요. 새 아키텍처 세션이 설계 중이에요.

## 작업 로그

- 2026-12-11: 메모리 스토어 네 메서드의 '살아 있는 자기 레코드' 조건을 모듈 함수 `findLiveRecord(byId, { userId, id })` 하나로 옮기고,
  두 구현 공통 테스트 1건을 더했다. 검증: bff tsc, `biome check`, `lint:deps` 통과. 로컬 PostgreSQL 16 임시 클러스터와 Redis로 bff 전체 테스트를 돌렸다(실패 0).
