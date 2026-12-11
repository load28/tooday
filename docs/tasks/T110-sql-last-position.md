# T110 — SQL 어댑터의 마지막 position 조회를 한 곳으로

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-11
- 완료: 2026-12-11

## 배경

`apps/bff/src/modules/task/adapters/sql.ts`의 `SqlProjectStore.create`와 `SqlTaskStore.create`가 같은 모양의 조회를 한 벌씩 갖고 있다.
그 유저의 행을 `position` 내림차순으로 한 행만 읽어(`orderBy('position', 'desc').limit(1)`) 그 값을 `orderKeyAfter(last?.position ?? null)`에 넘긴다.
테이블 이름만 다르다.

메모리 어댑터는 T108에서 같은 규칙을 모듈 함수 `lastPosition(records, userId)` 하나로 모았다. SQL 쪽은 아직 두 벌이라
한 곳만 바뀌면 프로젝트와 태스크의 키 규칙이 어긋날 수 있다. 같은 파일의 `assertBelowQuota(trx, table, userId, quota)`는
이미 `'tasks' | 'projects'` 테이블 이름을 받는 모듈 함수로 두 스토어가 함께 쓴다.

## 작업 내용

- `assertBelowQuota` 아래, `TASK_COLUMNS` 위에 모듈 함수를 둔다.
  `lastPosition(trx: Transaction<DatabaseSchema>, table: 'tasks' | 'projects', userId: string): Promise<string | null>`.
  본문은 지금 조회 그대로이고 `selectFrom`의 테이블 이름 자리만 `table`이다. 반환은 `last?.position ?? null`.
- 두 `create`의 조회 자리는 `const last = await lastPosition(trx, '<table>', userId);`, 삽입 값은 `position: orderKeyAfter(last)`로 바꾼다.
- 테스트는 더하지 않는다. T108이 더한 두 구현 공통 테스트("새 프로젝트는 id 순서와 상관없이 그 유저의 마지막 프로젝트 뒤에 붙는다")가 이 조회를 덮는다.

바뀌지 않는 것:

- 생성되는 SQL과 파라미터가 같다. `select "position" from "<table>" where "user_id" = $1 order by "position" desc limit $2`, `[userId, 1]`.
- 조회는 전과 같은 자리(쿼터 검사 뒤, 새 id 생성과 삽입 앞), 같은 트랜잭션(`trx`)에서 한 번 실행된다.
- 삭제된 행도 계속 최댓값 후보에 들어간다(`deleted_at` 조건 없음). 메모리 어댑터의 `lastPosition`과 같다.
- 키를 만드는 `orderKeyAfter`는 호출하는 쪽에 그대로 둔다. 메모리 어댑터와 같은 모양이다.

근거:

- Kysely 0.29 `executeTakeFirst()`: "Executes the query and returns the first result or undefined if the query returned no result."
  (설치된 `kysely/dist/util/executable.d.ts`). 그래서 `last?.position ?? null`이 결과 없음을 `null`로 바꾸는 지금 동작이 그대로 함수 안으로 간다.
- `platform/ordering.ts`의 `orderKeyAfter(last)`는 `generateKeyBetween(last, null)`이라 `last`가 그 유저의 최댓값이어야 맨 뒤 키가 된다.

## 완료 기준

- [x] 마지막 position 조회가 `sql.ts`에 한 번만 있다
- [x] 두 테이블에서 생성되는 SQL·파라미터가 바꾸기 전과 같다 (아키텍처 설계에서 Kysely 컴파일 결과로 확인)
- [x] CI의 bff typecheck, `biome check`, `lint:deps`, bff 전체 테스트 통과

## 대화 기록

> **사용자**: 주간한도 30프로까지 다시 진행해보자
>
> **Claude**: 주간 사용량이 26%라 16회차를 시작했어요. 새 아키텍처 세션이 설계 중이에요.

## 작업 로그

- 2026-12-11: `SqlProjectStore.create`와 `SqlTaskStore.create`의 마지막 position 조회를 모듈 함수 `lastPosition(trx, table, userId)` 하나로 옮겼다.
  검증: bff tsc, `biome check`, `lint:deps` 통과. 로컬 PostgreSQL 16 임시 클러스터와 Redis로 bff 전체 테스트를 돌렸다(실패 0).
