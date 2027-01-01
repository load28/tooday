# T406 — 스냅샷 응답의 이름을 뜻에 맞춘다 (TaskRangeResponse → TaskSnapshotResponse)

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2027-01-01
- 완료: 2027-01-01

## 배경

`packages/shared/src/sync.ts`의 `taskRangeResponseSchema`와 `TaskRangeResponse`는 `task.snapshot`의 답이다(main 18fcb60).
범위(scope)는 넷(`range`, `task`, `project`, `projects`, 같은 파일의 `taskScopeSchema`)인데, 이름과 JSDoc은 그중 하나인 날짜 범위를 말했다.

```ts
/**
 * 메인(오늘) 화면 한 번의 조회로 주간 창의 태스크·프로젝트 라벨과
 * 동기화 커서(이 유저의 현재 sync seq)를 함께 내려준다.
 */
export const taskRangeResponseSchema = v.object({ … });
```

웹은 업무 하나, 프로젝트 하나, 프로젝트 목록의 스냅샷도 이 타입으로 받는다(`apps/web/src/entities/task/ports.ts`의 `snapshot`,
`task-sync.ts`의 `fetchSnapshot`, `source-rows.ts`의 `applySnapshots`). 읽는 사람은 이 타입이 날짜 범위 조회에만 쓰인다고 읽는다.

## 작업 내용

목적 하나: **스냅샷 응답의 이름과 설명을 네 범위의 답으로 맞춘다.** 동작은 바꾸지 않는다.

- `taskRangeResponseSchema` → `taskSnapshotResponseSchema`, `TaskRangeResponse` → `TaskSnapshotResponse`. 옛 이름의 별칭은 남기지 않는다.
  남기면 두 이름이 함께 살아 이름을 바꾼 뜻이 사라진다.
- JSDoc은 실제 코드대로 적는다. 태스크는 그 범위의 것이고, 프로젝트는 범위와 상관없이 이 유저의 것 전체다
  (`apps/bff/src/modules/task/adapters/sql/sync-reader.ts`의 `snapshot`이 `listByUser`를 부른다). 커서는 같은 REPEATABLE READ 트랜잭션에서 읽는다.
  `task.range`도 같은 꼴을 돌려준다는 것과 커서가 델타(`task.changes`)의 시작점이라는 것을 한 줄로 적는다.
- 쓰는 곳(웹 entities/task, BFF task 모듈, 테스트와 픽스처 16개 파일)을 새 이름으로 바꾼다. 이름이 길어져 줄이 130자를 넘는 두 곳은 biome 형식으로 줄을 나눴고,
  가져오기 목록은 biome의 순서대로 자리를 옮겼다. 그 밖의 수정은 없다.
- 그대로 두는 것: `TaskRangeRequest`, `taskRangeRequestSchema`, `taskRangeEntries`, `checkTaskRange`(정말 날짜 범위의 요청이다),
  `task.range` 프로시저와 그 JSDoc(그 프로시저는 정말 날짜 범위를 받는다), 끝난 태스크 문서의 옛 이름(그때의 기록).

### 기각한 대안

| 방법 | 까닭 |
| --- | --- |
| `TaskSnapshot`(Response 없이) | 계약의 다른 답이 모두 `…Response`다(`SyncChangesResponse`, `ProjectListResponse`, `TaskInsightsResponse`) |
| 옛 이름을 별칭으로 남기기 | 두 이름이 함께 살아 어느 것을 쓸지 다시 갈린다 |
| `task.range` 엔드포인트 지우기 | 네이티브가 쓰는지는 사용자만 안다. 이 태스크가 아니다 |
| 이 스키마를 tRPC `.output()`에 걸기 | 응답을 검증하게 되어 동작이 바뀐다. 다른 일이다 |

## 확인한 것

이름만 바뀌므로 변이 대신 main과 견줬다. 작업 환경에 의존성이 없어 CI의 임시 커밋으로 재고 되돌렸다. main은 18fcb60, 견준 코드는 이 태스크의 이름 바꾸기 커밋이다.

[실행 A](https://github.com/load28/tooday/actions/runs/53073574806)에서 main과 이 브랜치를 같은 러너에서 차례로 돌렸다.
실행 A가 실패로 표시된 것은 마지막 단계에서 서버 `index.mjs`의 해시가 main과 달라 `diff`가 0이 아닌 값으로 끝났기 때문이다. 검사·테스트·빌드는 모두 통과했고, 그 차이는 아래 실행 B에서 빌드 시각임을 확인했다.

| 항목 | main | T406 |
| --- | --- | --- |
| `apps`·`packages`의 옛 이름 줄 | 56 | 0 |
| 새 이름 줄 | 0 | 56 |
| typecheck / biome / lint:deps | 통과 / 통과(경고 17) / 통과 | 통과 / 통과(경고 17) / 통과 |
| BFF 테스트(PostgreSQL·Redis) | 2,054 통과, 건너뜀 0 | 2,054 통과, 건너뜀 0 |
| shared 테스트 | 91 통과 | 91 통과 |
| 웹 테스트 | 파일 77, 1,095 통과 | 파일 77, 1,095 통과 |

웹 빌드(`NITRO_PRESET=node-server`)는 [실행 B](https://github.com/load28/tooday/actions/runs/53075137201)에서 main, 이 브랜치, main을 한 번 더, 같은 러너에서 차례로 빌드해 `.output`의 파일 249개를 모두 견줬다.

- 브라우저 JS 36개를 포함한 247개가 main과 같다.
- 다른 둘은 main을 두 번 빌드해도 다르다. `nitro.json`은 `date` 한 줄, `server/index.mjs`는 정적 파일 표의 `mtime` 줄들(diff에서 바뀐 줄 366)이고, 이 줄들을 빼면 같다.
  빌드한 시각이 들어가는 줄이라 이 변경과 상관없다.

## 대가와 한계

- 사용자에게 보이는 것은 달라지지 않는다. 읽는 사람이 타입 이름에서 얻는 뜻만 바뀐다.
- 이름을 쓰는 곳 56줄이 바뀌어, 같은 줄을 고치는 다른 변경과 충돌하기 쉽다. 같은 회차의 T403·T404·T405와는 파일이 겹치지 않는다.
- `task.range`의 답도 이 타입이라, 그 엔드포인트만 보는 사람에게는 "스냅샷"이라는 이름이 한 단계 멀다. JSDoc이 그 관계를 적는다.

## 완료 기준

- [x] 옛 이름이 `apps`·`packages`에 없다
- [x] JSDoc이 네 범위의 스냅샷을 말한다
- [x] typecheck / biome / lint:deps / 웹·BFF·shared 테스트가 통과하고 테스트 수가 main과 같다(실행 A)
- [x] 웹 빌드 산출물이 빌드 시각 줄 말고는 main과 같다(실행 B)

## 대화 기록

> **사용자**(2027-01-01): 한회차 더해봐

> **Claude(코디네이터)**: 너는 tooday(load28/tooday) 124회차 T406의 개발 세션이다. [중략] 요지: TaskRangeResponse·taskRangeResponseSchema를 TaskSnapshotResponse·taskSnapshotResponseSchema로 바꾸고 "주간 창" JSDoc을 네 범위 스냅샷의 답으로 고친다. 옛 이름 별칭은 남기지 않고, 날짜 범위 요청 타입(TaskRangeRequest 등)은 그대로. 확인: 옛 이름 0줄, 검사·테스트 통과, 테스트 수 main과 같음, 웹 빌드 JS가 main과 같음. [중략]

## 작업 로그

- 2027-01-01: 이름을 바꾸고 JSDoc을 고쳤다. 검사·테스트·빌드 산출물은 다른 워크플로의 임시 커밋으로 main과 견줬고 그 커밋은 되돌렸다.
