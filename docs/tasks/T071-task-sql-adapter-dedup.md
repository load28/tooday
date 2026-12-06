# T071 — SqlTaskSyncReader 중복 정리 (동작 불변)

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-06
- 완료: 2026-12-06

## 배경

`apps/bff/src/modules/task/adapters/sql.ts`에 같은 모양의 코드가 반복된다.

- `SqlTaskSyncReader`의 `snapshot`·`range`·`changes`가 모두
  `db.transaction().setIsolationLevel('repeatable read').execute(...)` 후 마지막에
  `currentSyncSeq`로 커서를 읽는 보일러플레이트를 3번 반복한다.
- `SqlTombstonePruner.pruneTombstones`의 tasks·projects 정리 SQL이 victims CTE만 다르고
  `removed`(하드 삭제)·`bumped`(users.sync_pruned_seq GREATEST 갱신)·count 부분이 같다.

## 작업 내용

- 파일 안 helper `readSyncSnapshot(db, userId, read)`로 REPEATABLE READ 트랜잭션 + 마지막 커서
  읽기를 합친다. 세 메서드는 트랜잭션 안에서 무엇을 읽는지만 남긴다.
- 파일 안 helper `pruneTombstoneBatch(db, table, victims)`로 tombstone 정리 CTE를 합친다.
  테이블별 victims 선택(프로젝트는 살아 있는 태스크 참조 제외, `for update of p`)만 호출부에 둔다.
- 다른 어댑터와 공유하는 모듈은 만들지 않는다(기각: 범위 밖, T072 memory 어댑터와 이름만 맞춘다).
- 생성 SQL 의미·격리 수준·읽기 순서(데이터 → 커서)는 그대로 둔다. 테스트 파일은 수정하지 않는다.

## 완료 기준

- [x] repeatable-read 보일러플레이트 1곳, tombstone 정리 CTE 1곳으로 합쳐진다
- [x] typecheck / test / check / lint:deps / build 통과 (테스트 파일 무수정)

## 대화 기록

> **사용자**: 지수 1라운드 계획 B: SqlTaskSyncReader repeatable-read 트랜잭션 보일러플레이트 3회·tombstone CTE 2개 중복 정리

## 작업 로그

- 2026-12-06: 태스크 생성.
- 2026-12-06: `readSyncSnapshot`·`pruneTombstoneBatch`로 합쳤다. 테스트 파일 무수정으로
  typecheck / test(bff 509·web 141·shared 19 pass) / check / lint:deps / build 통과.
