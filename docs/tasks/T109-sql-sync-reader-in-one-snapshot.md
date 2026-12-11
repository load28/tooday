# T109 — SQL 동기화 리더의 REPEATABLE READ 트랜잭션을 한 곳으로

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-11
- 완료: 2026-12-11

## 배경

`apps/bff/src/modules/task/adapters/sql.ts`의 `SqlTaskSyncReader`는 `snapshot`, `range`, `changes` 세 메서드가 각자
`this.db.transaction().setIsolationLevel('repeatable read').execute(async (trx) => …)`를 쓴다.

이 클래스의 약속은 "데이터와 커서를 한 REPEATABLE READ 스냅샷에서 읽어 커서가 데이터보다 앞서지 않게 한다"이다(T017).
그 약속을 지키는 한 줄이 세 벌로 흩어져 있어, 메서드를 하나 더 만들거나 한 곳을 고칠 때 격리 수준이 빠져도 드러나지 않는다.
지금 테스트는 연결 하나로 순서대로 읽기 때문에 격리 수준을 바꿔도 모두 통과한다.

## 작업 내용

- 생성자 아래에 private 메서드를 둔다.
  `inOneSnapshot<T>(read: (trx: Transaction<DatabaseSchema>) => Promise<T>): Promise<T>` — 본문은
  `this.db.transaction().setIsolationLevel('repeatable read').execute(read)` 한 줄이다.
- 세 메서드는 `this.inOneSnapshot(async (trx) => { … })`로 바꾼다. 콜백 본문(정리 seq 확인 주석 포함)은 그대로 둔다.
- 테스트는 더하지 않는다. 결과는 기존 리더 계약 테스트(두 구현 공통)가 덮는다.

바뀌지 않는 것:

- 같은 빌더 체인에 같은 콜백을 넘긴다. 격리 수준, 실행 순서, 반환값, 던지는 에러가 전과 같다.
- `InMemoryTaskSyncReader`, 포트(`TaskSyncReader`), `range`와 `snapshot`의 관계는 건드리지 않는다.

근거:

- PostgreSQL 18 문서 13.2.2 Repeatable Read Isolation Level: 트랜잭션 제어문이 아닌 첫 문장이 시작할 때의 스냅샷을 보고, 한 트랜잭션 안의
  연속된 SELECT는 같은 데이터를 본다. https://www.postgresql.org/docs/18/transaction-iso.html
- Kysely 0.29 `TransactionBuilder`: `setIsolationLevel(isolationLevel)`과
  `execute<T>(callback: (trx: Transaction<DB>) => Promise<T>): Promise<T>` (설치된 `kysely/dist/kysely.d.ts`).
  콜백을 이름으로 넘겨도 타입과 동작이 같다.

## 완료 기준

- [x] `setIsolationLevel('repeatable read')`가 `SqlTaskSyncReader`에 한 번만 있다
- [x] CI의 bff typecheck, `biome check`, `lint:deps`, bff 전체 테스트 통과

## 대화 기록

> **사용자**: 주간한도 30프로까지 다시 진행해보자
>
> **Claude**: 주간 사용량이 25%라 15회차부터 다시 시작할게요. 30%에 닿으면 멈추고 알려드릴게요.
>
> **Claude**: 15회차 아키텍처 세션이 새로 설계를 시작했어요. 설계가 오면 개발 세션 두 개를 띄울게요.
>
> **Claude**: 매시 백업 루틴도 다시 켜뒀어요.
>
> **Claude**: 15회차 설계가 나왔고, 개발 세션 두 개를 새로 띄웠어요.
>
> - **T108 (bff):** 메모리 어댑터의 프로젝트·태스크 스토어에 한 벌씩 있는 `lastPosition`을 모듈 함수 하나로 모아요. 만든 순서대로 목록이 나오는지 보는 테스트도 하나 더해요.
> - **T109 (bff):** SQL 동기화 리더의 세 메서드가 각자 여는 REPEATABLE READ 트랜잭션을 `inOneSnapshot` 하나로 모아요.
>
> **Claude**: 설계 합의. 설계대로 구현합니다.

## 작업 로그

- 2026-12-11: `SqlTaskSyncReader`의 세 메서드가 각자 쓰던 REPEATABLE READ 트랜잭션 체인을 private 메서드 `inOneSnapshot`으로
  모았다. 콜백 본문은 그대로 두고 테스트는 더하지 않았다. 검증: bff tsc, `biome check`, `lint:deps` 통과.
  로컬 PostgreSQL 16 임시 클러스터와 Redis로 bff 전체 테스트 560개(실패 0)를 돌렸다. `inOneSnapshot`의 격리 수준을
  read committed로 바꿔도 560개가 모두 통과해, 이 한 줄은 지금 테스트가 아니라 리뷰로 지킨다는 것도 확인했다.
