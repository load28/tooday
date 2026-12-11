# T108 — 메모리 어댑터의 마지막 position 조회를 한 곳으로

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-11
- 완료: 2026-12-11

## 배경

`apps/bff/src/modules/task/adapters/memory.ts`의 `InMemoryProjectStore`와 `InMemoryTaskStore`가 같은 본문의 private
`lastPosition(userId)`를 한 벌씩 갖고 있다. 둘 다 `create`에서 `orderKeyAfter(this.lastPosition(userId))`로 새 행의 정렬 키를 만든다.

이 함수는 SQL 어댑터(`sql.ts`)의 `create`가 하는 "그 유저의 position 최댓값 한 행" 조회를 메모리에서 흉내 내는 규칙이다.
SQL 조회처럼 삭제된 행(tombstone)도 대상에 넣는다. 한 규칙이 두 벌이라 한 곳만 바뀌면 프로젝트와 태스크의 키 규칙이 어긋날 수 있다.
같은 파일의 `assertBelowQuota`는 이미 레코드 이터러블과 `userId`를 받는 모듈 함수로 두 스토어가 함께 쓴다.

지금 테스트는 생성 순서가 id 순서와 다를 때 `listByUser`가 생성 순서를 지키는지 확인하지 않는다. 그래서 프로젝트 `create`가
`orderKeyAfter(null)`로 늘 같은 키를 만들어도 기존 테스트는 모두 통과한다(같은 키면 id 순으로 정렬돼 우연히 맞는다).

## 작업 내용

- `byDateAndStartAt` 아래, `assertBelowQuota` 위에 모듈 함수
  `lastPosition(records: Iterable<{ userId: string; position: string }>, userId: string): string | null`을 둔다.
  본문은 지금 메서드 본문 그대로이고 `this.byId.values()` 자리만 `records`로 바뀐다.
- 두 스토어의 private `lastPosition` 메서드를 지운다.
- 두 `create`는 `orderKeyAfter(lastPosition(this.byId.values(), userId))`로 바꾼다.
- `adapters.test.ts`에 두 구현(memory, sql) 공통 테스트 1건을 더한다. 큰 id의 프로젝트를 먼저, 작은 id의 프로젝트를 나중에 만들고
  `listByUser`가 생성 순서로 돌려주는지 본다.

바뀌지 않는 것:

- 삭제된 레코드도 계속 최댓값 후보에 들어간다. SQL `create`의 position 조회도 `deleted_at` 조건이 없다.
- 키를 만드는 `orderKeyAfter`는 호출하는 쪽에 그대로 둔다. SQL 어댑터도 조회 결과를 `orderKeyAfter`에 넘긴다.
- 태스크의 position은 지금 어떤 조회도 읽지 않는다. 본문을 그대로 옮기므로 값은 전과 같다.

근거:

- MDN `Map.prototype.values()`: 호출마다 새 이터레이터를 돌려준다. 함수 안에서 한 번 순회하는 지금과 결과가 같다.
  https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Map/values
- `platform/ordering.ts`의 `orderKeyAfter(last)`는 `generateKeyBetween(last, null)`이라 `last`가 그 유저의 최댓값이어야 맨 뒤 키가 된다.

## 완료 기준

- [x] 마지막 position 조회 본문이 `memory.ts`에 한 번만 있다
- [x] 새 테스트가 바꾸기 전 `memory.ts`에서도 통과한다 (아키텍처 설계에서 확인)
- [x] CI의 bff typecheck, `biome check`, `lint:deps`, bff 전체 테스트 통과

## 대화 기록

> **사용자**: 주간한도 30프로까지 다시 진행해보자
>
> **Claude**: 설계 합의합니다. main 2247407 위에서 설계 diff가 그대로 적용돼, 바로 구현과 검사로 넘어갑니다.

## 작업 로그

- 2026-12-11: 두 메모리 스토어의 private `lastPosition`을 모듈 함수 `lastPosition(records, userId)` 하나로 옮기고, 두 구현 공통 테스트 1건을 더했다. 검증: bff tsc, `biome check`, `lint:deps` 통과. 로컬 PostgreSQL 16 임시 클러스터와 Redis로
  bff 전체 테스트 562개(실패 0)를 돌렸다. 새 테스트는 바꾸기 전 `memory.ts`에서도 memory·sql 모두 통과했다. 메모리 프로젝트 `create`를
  `orderKeyAfter(null)`로 바꾸면 어댑터 테스트 중 새 테스트(memory) 1건만 실패하는 것도 확인했다.
