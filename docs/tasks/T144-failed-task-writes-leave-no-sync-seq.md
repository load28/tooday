# T144 — 대상이 없는 태스크 쓰기는 sync seq를 쓰지 않게

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-12
- 완료: 2026-12-12

## 배경

태스크 쓰기는 `withUserSyncSeq`(`apps/bff/src/platform/db/sync.ts`) 트랜잭션 안에서 먼저 유저 잠금을 잡고
`sync_counters`의 seq를 하나 올린 뒤 행을 쓴다. `SqlTaskStore.update`·`remove`(`apps/bff/src/modules/task/adapters/sql.ts`)는
대상 행이 없으면(남의 태스크, 없는 ID, 이미 삭제됨) `null`·`false`를 **돌려주며 트랜잭션을 커밋**한다. 그래서 실패한 쓰기도
카운터를 올린 채 남는다. 라우터(`apps/bff/src/modules/task/router.ts`)가 그 뒤에 `TASK_NOT_FOUND`를 던지지만 이미 커밋된 뒤다.

같은 포트의 메모리 어댑터(`InMemoryTaskStore`)는 대상이 없으면 카운터를 건드리지 않는다. 두 어댑터가 같은 입력에 다른 커서를
낸다. 확인(PG16): 태스크 하나를 만들고 없는 ID로 update 한 번, remove 한 번을 하면 SQL 커서는 3, 메모리 커서는 1이다. 없는 ID로
update를 300번 하면 SQL 커서가 300 오른다.

- 실패한 요청이 상태를 남긴다. 클라이언트는 행이 없는 seq 구간을 받는다(무해하지만 의미 없는 쓰기와 WAL 기록이다).
- 포트 계약 테스트 하나(`남은 변경이 정확히 limit개면 …`)는 이 SQL 쪽 부작용으로 "커서 > 마지막 행 seq" 상황을 만들고 있었다.
  메모리 어댑터에서는 그 상황이 생기지 않아, 같은 테스트가 두 어댑터에서 서로 다른 것을 검사했다.

`create`는 이미 같은 모양이다. 쓰기 트랜잭션 안에서 `PROJECT_NOT_FOUND`·`QUOTA_EXCEEDED`를 던지고, 트랜잭션은 롤백되어
seq도 되돌아간다(Kysely `db.transaction().execute()`: 콜백이 던지면 롤백 후 다시 던진다).

## 작업 내용

규칙: 실패한 쓰기는 쓰기 트랜잭션 안에서 도메인 에러를 던져 롤백한다. 실패를 값으로 돌려준 뒤 바깥에서 던지지 않는다.

- 포트 `TaskStore`: `update(): Promise<Task>`, `remove(): Promise<void>`. 대상이 없으면 `TASK_NOT_FOUND`를 던진다(JSDoc을
  사실에 맞게 고친다).
- SQL 어댑터: `update`·`remove`가 `returning` 결과가 없으면 `withUserSyncSeq` 콜백 안에서 `DomainError(TASK_NOT_FOUND)`를
  던진다. 트랜잭션이 롤백되어 카운터 증가도 사라진다.
- 메모리 어댑터: 같은 자리에서 같은 에러를 던진다(카운터는 원래 건드리지 않는다).
- 라우터: `update`·`delete`의 `null`·`false` 확인과 `TASK_NOT_FOUND` 변환을 지운다. 스토어 에러가 그대로 나가므로
  클라이언트가 받는 오류(`NOT_FOUND`, `appCode: TASK_NOT_FOUND`)는 같다.
- 포트 계약 테스트:
  - `null`·`false`를 기대하던 테스트를 `TASK_NOT_FOUND` 거부로 바꾼다.
  - 새 테스트: 삭제된 태스크에 update, 다시 remove, 남의 update를 하면 각각 실패하고 그때마다 커서가 그대로다(update와 remove를
    따로 확인해 한쪽만 고친 변이도 잡는다).
  - `남은 변경이 정확히 limit개면 …` 테스트는 실패한 update로 만들던 "커서 > 마지막 행 seq"를 실제로 그 상황이 생기는 경로
    (마지막 seq의 tombstone 정리)로 바꾼다. 이름은 `남은 변경을 다 받으면 커서를 마지막 행이 아니라 현재 seq로 옮긴다`.
    받은 커서로 다시 요청해도 만료되지 않는 것까지 본다. "정확히 limit개 남으면 hasMore false"는 `limit만큼 끊어 받아도 …`
    테스트의 마지막 페이지와 `sync.test.ts`가 이미 검사한다.

측정(로컬 PG16, 같은 프로세스에서 지금/변경 교차 2회, 각 300번): 실패한 update 한 번의 지연은 p50 0.5~0.9ms로 두 쪽이
차이 없이 섞였다. 속도 개선이 아니라 정합성 수정이다(커밋 제목 `fix`).

기각한 대안:

- seq를 쓰기 직전에 발급(`withUserSyncSeq`가 `issueSeq()` 함수를 넘김): update·remove는 대상 확인 쿼리가 하나 늘어 성공
  경로가 느려진다. 실패는 드물고 성공이 대부분이다.
- 대상 확인과 카운터 증가를 CTE 한 문장으로: 읽는 사람이 따라가기 어렵다.

이번 범위 밖(다음 후보): 클라이언트 ID 재시도(T066)로 `create`가 기존 행을 돌려줄 때도 SQL은 seq를 하나 쓴다. 이것은 실패가
아니라 성공이라 롤백할 수 없고, 발급 시점을 옮기는 설계가 필요하다.

바뀌지 않는 것: 응답 계약과 화면, 성공한 쓰기의 seq 규칙, 클라이언트가 받는 오류 코드.

## 완료 기준

- [x] 대상 없는 update·remove 뒤 SQL·메모리 커서가 그대로다(새 포트 계약 테스트)
- [x] update·remove가 대상이 없으면 `TASK_NOT_FOUND`로 거부한다(memory·sql)
- [x] 변이(SQL update만 커밋 뒤에 던짐, SQL remove만 커밋 뒤에 던짐, 현재 seq 대신 마지막 행 seq를 커서로)에서 테스트가 실패한다
- [x] 라우터를 거친 update·delete의 not found 응답이 그대로다(`app.test.ts` 통과)
- [x] bff typecheck, `biome check`, `lint:deps`, bff 전체 테스트 통과

## 대화 기록

> **사용자**: 좋아 계속하고싶어 이번엔 리퍅토링이 아니라 기존 기능의 성능 개선 또는 문제해결 그리고 사람 인지부하 고려된 코드 그리고 가독성과 확장성을 고려하도록 갸선하고싶다. 리팩토링이 아님 화면의 기능 변경은 없고 내부 동작이 달라져도됨 이때 작업 원칙과 코드 작성원칙은 리팩토링과 같음 내가 멈추라고 할때까지하자
>
> **사용자**: 엔터프라이즈로 가려면 이 내용은 작업목록에 넣어놓자 개선으로 대신 무조건이 아니라 충분히 각각 기존방식대로 검토후 진행하자 아예 안해도 됨 필요하면 적합하게 적용함

## 작업 로그

- 2026-12-12: 아키텍처 설계(33회차). 초안 diff를 origin/main 33b2ac8에 `git apply --check`로 확인했다.
- 2026-12-12: 포트 `update`·`remove`가 대상이 없으면 쓰기 트랜잭션 안에서 `TASK_NOT_FOUND`를 던지게 하고(SQL·메모리),
  라우터의 `null`·`false` 확인을 지웠다. 포트 계약 테스트를 거부 기대로 바꾸고, 실패한 update·remove 뒤 커서가 그대로인
  테스트와 tombstone 정리로 만든 커서 꼬리 테스트를 더했다. 변이(SQL remove만 커밋 뒤에 던짐)에서 새 테스트가 실패했다.
  검증: bff tsc, `biome check`, `lint:deps`, bff 전체 테스트 620 pass / 0 skip / 0 fail (PG16, Redis).
