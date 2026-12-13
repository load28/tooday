# T149 — 생성 재시도는 sync seq를 쓰지 않게

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-13
- 완료: 2026-12-13

## 배경

T066으로 클라이언트가 보낸 ID로 다시 생성하면 새 행 없이 기존 행을 돌려준다. SQL 어댑터는 이 확인을
`withUserSyncSeq` 안에서 한다(`apps/bff/src/modules/task/adapters/sql.ts:283` 태스크, `:143` 프로젝트).
`withUserSyncSeq`(`apps/bff/src/platform/db/sync.ts:20`)는 잠금을 잡자마자 `sync_counters`를 올리고 그 seq를 넘긴다.
그래서 재시도가 기존 행을 돌려주며 성공하면, 아무 행에도 쓰지 않은 seq가 커밋된다.

메모리 어댑터는 재시도 확인 뒤에만 `counter.next()`를 부른다(`apps/bff/src/modules/task/adapters/memory.ts:253`,
`:164`). 같은 포트인데 SQL만 커서가 오른다. 확인: 같은 ID로 두 번 만들면 커서가 SQL은 2, 메모리는 1이다.

T144는 실패한 쓰기를 트랜잭션 안에서 던져 롤백하게 해 같은 문제를 막았다. 재시도는 실패가 아니라 성공이라 롤백으로
막을 수 없다. 33회차 노트는 커서 gap이 이제 tombstone 정리와 이 경로에서만 생긴다고 적었다.

## 작업 내용

seq 발급을 잠금과 나눠, 쓸 행이 정해진 뒤에 발급하게 한다.

- `sync.ts`: 잠금만 잡는 `withUserSyncLock(db, userId, (trx, issueSeq) => …)`을 둔다. `issueSeq`는 같은 트랜잭션에서
  카운터를 올리고 seq를 돌려준다. 카운터 upsert는 모듈 안 함수 `nextSyncSeq`로 옮기고 내보내지 않는다. 그래서 seq는 여전히
  잠금 안에서만 발급된다(발급 순서 = 커밋 순서). `withUserSyncSeq`는 `withUserSyncLock` 위에서 곧바로 `issueSeq()`를
  부르는 모양으로 남는다. update·remove는 그대로 이것을 쓴다(대상이 없으면 T144대로 던져 롤백한다).
- `sql.ts`: 태스크·프로젝트 `create`는 `withUserSyncLock`을 쓰고, 재시도 확인·쿼터·마지막 위치를 본 뒤 insert 바로 앞에서
  `issueSeq()`를 부른다. 새로 만드는 경로의 쿼리 수는 그대로이고 순서만 바뀐다. 재시도 경로는 카운터 쓰기가 빠진다.
- 기존 주석 3곳(`sql.ts` 쿼터 검사 JSDoc, `schema.ts` `SyncCountersTable`, 쿼터 경합 테스트)이 가리키는 함수 이름을
  `withUserSyncLock`으로 고친다.

바뀌지 않는 것: API 응답, 화면, 메모리 어댑터, 포트, 라우터, 오류 코드.

기각한 대안:
- 재시도 확인을 `withUserSyncSeq` 밖으로: 잠금 밖이라 동시 재시도가 둘 다 "없음"을 보고 PK 충돌이 난다.
- `issueSeq`를 update·remove에도: 33회차에서 기각(대상 확인 쿼리 +1). 이들은 seq를 먼저 받고 실패하면 롤백하는 지금 모양이 더 짧다.
- `nextSyncSeq`를 내보내기: 잠금 밖에서 부르는 길이 생겨 발급 순서와 커밋 순서가 어긋날 수 있다.

## 완료 기준

- [x] 같은 ID 재시도 뒤 커서가 SQL·메모리 모두 1(태스크, 프로젝트 각각)
- [x] 변이: 태스크만 먼저 발급, 프로젝트만 먼저 발급, 잠금 제거, 메모리 먼저 발급 — 각각 테스트가 실패한다
- [x] bff typecheck, `biome check`, bff 전체 테스트 통과(PG_TEST_URL)

## 대화 기록

> **사용자**: 좋아 계속하고싶어 이번엔 리퍅토링이 아니라 기존 기능의 성능 개선 또는 문제해결 그리고 사람 인지부하 고려된 코드 그리고 가독성과 확장성을 고려하도록 갸선하고싶다. 리팩토링이 아님 화면의 기능 변경은 없고 내부 동작이 달라져도됨 이때 작업 원칙과 코드 작성원칙은 리팩토링과 같음 내가 멈추라고 할때까지하자
>
> [중략]
>
> **사용자**: 주간한고 70프로까지 회차를 진행하자

## 작업 로그

- 2026-12-13: 아키텍처 설계(35회차). 초안 diff를 origin/main 50e39da에 `git apply --check`로 확인했다.
- 2026-12-13: 구현. 초안 diff를 그대로 적용했다. 변이 4개는 각각 adapter 테스트 1개씩 실패했다: 태스크 create만 잠금 직후
  발급(sql 태스크 재시도), 프로젝트 create만 잠금 직후 발급(sql 프로젝트 재시도), advisory lock 제거(동시 생성 쿼터 경합),
  메모리 태스크 create의 재시도 경로에서 `counter.next()`(memory 태스크 재시도). bff typecheck, `biome check`(4파일),
  bff 전체 테스트 624개 중 592 pass / 32 skip(Redis) / 0 fail(PG16 로컬, 이 작업 전용 테스트 DB).
