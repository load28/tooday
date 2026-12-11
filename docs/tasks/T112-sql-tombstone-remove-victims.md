# T112 — SQL tombstone 정리의 삭제·정리 seq 갱신을 한 곳으로

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-11
- 완료: 2026-12-11

## 배경

`apps/bff/src/modules/task/adapters/sql.ts`의 `SqlTombstonePruner.pruneTombstones`는 태스크와 프로젝트에 대해 같은 모양의
트랜잭션을 한 벌씩 갖고 있다. 각 트랜잭션은 CTE 네 단계로 이뤄진다.

1. `victims` — 지울 tombstone을 고른다.
2. `removed` — 고른 행을 하드 삭제하고 `user_id`, `sync_seq`를 돌려준다.
3. `bumped` — 사용자별 최대 seq로 `users.sync_pruned_seq`를 올린다(`greatest`).
4. 지운 행 수를 센다.

테이블마다 다른 것은 1단계뿐이다. 프로젝트는 살아 있는 태스크가 참조하지 않는 것만 고른다. 2~4단계는 테이블 이름과 별칭만 다르고
같은 규칙이다. 두 벌이라 정리 seq 규칙을 한쪽만 고치면 태스크와 프로젝트의 커서 만료 판단이 어긋날 수 있다.

또 기존 테스트는 프로젝트 쪽 3단계를 확인하지 않는다. main 코드에서 프로젝트 CTE의 `greatest(...)`를 `u.sync_pruned_seq`로
바꿔도 bff 테스트가 모두 통과했다(아키텍처 설계에서 확인).

## 작업 내용

- `SqlTombstonePruner`에 private 메서드를 둔다.
  `removeVictims(table: 'tasks' | 'projects', victims: RawBuilder<unknown>): Promise<number>`.
  본문은 지금의 트랜잭션 하나 그대로이고, `victims` CTE 자리에 인자로 받은 `victims`를, `delete from` 자리에 `sql.table(table)`을 넣는다.
  삭제 대상 별칭은 두 테이블 공통으로 `r`이다.
- `pruneTombstones`는 테이블마다 1단계 SQL만 만들어 `removeVictims`에 넘긴다. 태스크 다음 프로젝트 순서, 테이블마다 한 트랜잭션은 그대로다.
- `kysely` 타입 import에 `RawBuilder`를 더한다.
- `tombstone.test.ts`에 테스트 하나를 더한다: "프로젝트 tombstone을 지우면 sync_pruned_seq를 그 프로젝트의 seq로 올린다".

바뀌지 않는 것:

- 생성되는 SQL과 파라미터가 같다. 다른 점은 삭제 대상 테이블 이름이 따옴표로 감싸지는 것(`"tasks"`, `"projects"`)과
  `removed` CTE 안의 별칭(`t`·`p` → `r`)뿐이다. 파라미터는 두 테이블 모두 `[deletedBefore, limit]` 순서 그대로다.
- 테이블마다 한 트랜잭션, 태스크를 먼저 정리하고 프로젝트를 나중에 정리하는 순서, `SKIP LOCKED`, 프로젝트의 참조 조건이 그대로다.
- 결과 `{ tasks, projects }`의 값이 같다.

기각한 대안:

- 1단계까지 한 템플릿으로 합치고 프로젝트 조건만 끼워 넣는 방식. 태스크 쪽 `for update skip locked`가 `for update of <별칭> skip locked`로
  바뀌는 등 SQL 모양이 더 바뀌고, 조건부 조각이 생겨 읽기 어려워진다. 테이블마다 다른 것은 1단계이므로 그 경계에서 나눈다.

근거:

- Kysely 0.29 `sql` 템플릿 태그(설치된 `kysely/dist/raw-builder/sql.d.ts`): "You can merge other `sql` expressions and queries using substitutions".
  같은 문서: "Substitutions can be values, other `sql` expressions, queries and almost anything else Kysely can produce and they get handled correctly."
  그래서 `victims` 조각 안의 `deletedBefore`, `limit`이 바깥 쿼리의 파라미터로 그대로 이어진다.
- 같은 파일 `sql.table`: "This can be used to add runtime table references to SQL snippets."
  같은 문서의 경고 "Using this with unchecked inputs WILL lead to SQL injection vulnerabilities."는 해당하지 않는다.
  인자 타입이 `'tasks' | 'projects'` 리터럴 유니온이라 바깥 입력이 들어올 수 없다.

## 완료 기준

- [x] 삭제·정리 seq 갱신·개수 세기 CTE가 `sql.ts`에 한 번만 있다
- [x] 두 테이블에서 생성되는 SQL이 테이블 이름 따옴표와 별칭 말고 같고, 파라미터가 같다 (아키텍처 설계에서 Kysely 컴파일 결과로 확인)
- [x] 새 테스트가 main 코드에서도 통과하고, 프로젝트의 정리 seq 갱신을 빼면 실패한다
- [x] CI의 bff typecheck, `biome check`, `lint:deps`, bff 전체 테스트 통과

## 대화 기록

> **사용자**: 주간한도 30프로까지 다시 진행해보자
>
> **Claude**: 주간 사용량이 28%라 17회차를 시작했어요. 새 아키텍처 세션이 설계 중이에요. 이 회차가 끝나면 30%에 가까울 것 같아서, 그때 다시 확인할게요.

## 작업 로그

- 2026-12-11: `SqlTombstonePruner`의 두 트랜잭션을 private 메서드 `removeVictims(table, victims)` 하나로 모으고, 프로젝트 정리 seq 테스트를 더했다.
  검증: bff tsc, `biome check`, `lint:deps` 통과. 로컬 PostgreSQL 16 임시 클러스터와 Redis로 bff 전체 테스트를 돌렸다(실패 0).
