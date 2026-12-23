# web 상태·캐시 정책

## DB·액션·Store의 경계

여기서 DB는 브라우저/SSR의 TanStack DB 서버 데이터 캐시다. 영속 원본은 서버에 있다.
DB는 Task·Project·인증 사용자·서버 집계와 저장 중인 낙관적 변경을 소유한다.
Store는 서버 원본도 액션 실행 상태도 아닌 클라이언트 상태를 소유한다. 작성 중인 값도
클라이언트 상태이며 기존 Form이나 지역 draft에 둘 수 있다.

| 계층 | 맡는 일 | 화면이 읽는 것 |
| --- | --- | --- |
| DB | 데이터 보관, 낙관적 반영, 실패 시 되돌리기 | live query 행 |
| Query (조회) | 서버 데이터를 가져와 DB 컬렉션에 채운다 | 직접 읽지 않는다 |
| Query (mutation) | 업무 액션 실행과 대기·오류 상태 | `useTaskAction`/`useAuthAction`의 `isPending`·`isError` |
| Store | 선택 날짜·탭·열린 시트 같은 화면 상태 | Atom 구독 |

업무 액션은 `useTaskAction(name)` / `useAuthAction(name)`으로 얻는다. 이 훅은 이름 있는 DB
명령을 `mutationFn`으로 하는 mutation을 반환한다. **mutation이 DB를 갱신하는 것이 아니라
`mutationFn`인 DB 명령이 갱신한다.** 그래서 화면이 `useMutation`에 서버 호출을 직접 넣지
못하도록 entities만 mutation을 만든다.
흐름은 **화면의 `mutate` → DB 명령 → 서버 요청과 DB 반영 → live query 갱신**이며, 같은 실행의
대기·오류는 mutation 상태로 화면에 돌아온다. 성공 후 화면 동작(이동·시트 닫기·draft 정리)은
`mutate(input, { onSuccess })`에 둔다. 화면은 catch로 실패를 따로 보관하지 않는다.
Store의 값 변경 자체를 자동 저장으로 해석하지 않는다. 명시적인 액션 호출이 저장을 시작한다.
서버 결과를 Store나 mutation 결과의 별도 원본으로 보관하지 않는다.

TanStack DB가 쓰기 상태를 직접 제공하지 않는 동안의 선택이다. 설치 버전(0.9.x)과 1.0 RC 모두
행의 대기 여부만 알려 주고 실패 상태는 없다(RFC TanStack/db#1625에서 `$writeStatus`,
`db.mutations` 제안 중). 로그아웃처럼 행이 없거나 삭제처럼 서버 확인 후 반영하는 액션도
같은 방식으로 진행 중을 표시해야 하므로 액션 단위 mutation 상태를 기준으로 삼는다.

페이지·feature 수명의 Store는 `@tanstack/react-store`의 실제 `Atom`을 사용한다. route나
feature 경계의 Provider가 `useCreateAtom`으로 Atom을 만들고 `createStoreContext`로
전달한다. 따라서 같은 화면 인스턴스끼리 상태를 공유하지 않고 Provider 재마운트 시
초기화된다. 하위 컴포넌트는 큰 화면 상태 객체나 callback 묶음을 props로 받지 않고,
필요한 Atom만 Context에서 얻어 `useAtom`으로 직접 구독한다. 서로 함께 열릴 수 없는
시트처럼 하나의 상태 머신인 값은 여러 boolean Atom 대신 하나의 union Atom으로 둔다.
모듈 전역 Atom은 여러 화면 인스턴스가 의도적으로 상태를 공유해야 할 때만 허용한다.

화면은 `useTaskServerQueries` / `useAuthServerQueries`로 조회하고 업무 액션은 `useTaskAction` / `useAuthAction`으로 얻는다.
Context는 이 두 기능만 전달한다. 명령 객체 자체는 화면에 공개하지 않는다. 원본 컬렉션·DbClient·동기화·SSR 복원·dispose는 공개하지 않는다.
서버 캐시 생성과 세션 수명은 라우터 조립 계층이 소유하며 feature의 내부 모듈 import는 의존성 검사로 금지한다.

## 소유권

| 데이터 | 소유자 | UI 접근 |
| --- | --- | --- |
| Task·Project 원본 | 사용자별 `entities/task/server-cache.ts` | DB live query |
| 프로젝트 전체·완료 건수 | 사용자별 집계 DB 컬렉션 | DB live query |
| 인증 사용자 | router / SSR 요청별 인증 DB 컬렉션 | DB live query |
| 액션 대기·오류 | 업무 액션 mutation (`useTaskAction`/`useAuthAction`) | `isPending`·`isError`·`reset` |
| 선택 날짜·탭·열린 시트 | 페이지 Store | Context로 Atom 객체 전달 후 개별 구독 |
| 첫 로드 이후 동기화 실패 | 서버 캐시의 `syncError` Atom | `useTaskSyncError()` |
| 입력 중인 값 | TanStack Form 또는 지역 draft | 폼의 검증·dirty 상태 유지 |

DB 조회 결과를 Atom이나 화면별 Query에 다시 복사하지 않는다. 컬렉션 ID에는 사용자
ID를 포함하고 브라우저 router / SSR 요청마다 별도의 데이터 환경을 만든다. 회사나
페이지별 컬렉션 레지스트리는 만들지 않는다.

## 업무 변경

`entities/task/commands.ts`의 이름 있는 액션을 호출한다. 화면은 API body나 캐시 패치를
조립하지 않는다. 액션은 변경 필드만 기존 tRPC 의도 기반 API로 보낸다.

- 제목·상태·프로젝트·일정 수정: DB 트랜잭션의 낙관적 변경 → 서버 요청 →
  서버 응답을 원본 sync에 적용 → 완료. 실패 시 그 트랜잭션의 변경만 제거한다.
- 같은 Task의 요청은 사용자 의도 순서대로 전송한다. 다른 Task는 병렬이다.
- 서버 `version`은 클라이언트에서 증가시키지 않는다. 늦은 서버 응답·스냅샷은
  마지막 수신 버전보다 새로울 때만 반영한다. 삭제 표식도 버전을 가진다.
- Project는 버전이 없어 동기화 seq로 비교하고, 마지막으로 받은 seq보다 새로울 때만 반영한다. 스냅샷은
  커서를, 델타는 그 행의 seq를 쓴다. 생성 응답도 그 행의 seq를 실으므로 늦게 온 응답이 먼저 반영된 델타나
  스냅샷을 되돌리지 않는다.
- Task·Project 생성은 서버 응답을 받은 뒤 반영한다. 삭제는 서버 확인 후 제거한다.
  모든 액션이 낙관적일 필요는 없다.
- 서버 응답은 전역 동기화 커서를 전진시키지 않는다. 다른 행의 미수신 변경을
  건너뛰지 않도록 커서는 `task.changes` 전체 적용 후에만 전진시킨다.
- 프로젝트 집계는 액션과 원격 변경에서 invalidate한다. 원격 변경은 델타에 액션 응답이 알리지
  않은 Task 버전이나 프로젝트 seq가 있을 때만이다. 자기 액션이 SSE로 돌아온 델타는 액션이 이미
  invalidate했으므로 다시 부르지 않는다. 원본이 가진 버전(스냅샷으로 받은 버전 포함)은 집계가 센
  버전이 아니므로 이 판단에 쓰지 않는다. 부분 로딩한 Task로 전체 완료 건수를 추정하지 않는다.
- 패턴 인사이트와 프로젝트 집계 Query는 무효화될 때만 오래된 것으로 본다(`staleTime: Infinity`). 화면 재진입·
  창 포커스·네트워크 재연결·SSR 하이드레이션으로는 다시 부르지 않는다. 바뀜은 위의 액션과 델타가 알린다. 끊겨
  있던 사이의 변경도 SSE에 다시 붙을 때 커서로 당긴 델타가 알린다. 그래서 두 집계는 동기화 커서가 생긴 뒤에
  읽어야 한다. 인사이트 화면은 프로젝트 원본을 읽은 뒤 인사이트를 부른다. 프로젝트 집계는 요청 함수가 프로젝트
  원본 준비(`projects.preload()`, 커서 생성)를 기다린 뒤 읽는다. SSR도 같은 순서라, 함께 싣는 커서 뒤의 변경은
  브라우저가 델타로 받는다.
- 두 집계의 무효화는 진행 중인 요청을 먼저 취소한다(`cancelQueries` 뒤 `invalidateQueries`). TanStack은 데이터가
  있는 Query의 진행 중 요청만 재조회 때 취소하고, 처음 불러오는 중인 요청은 그대로 받아 오래됨 표시를 지운다.
  그 요청은 변경 전 집계일 수 있으므로, 무효화 뒤에 보이는 결과는 무효화 뒤에 시작한 요청의 것이어야 한다.

기존 `optimisticPatch`의 전체 Query 스냅샷 복원과 `applyTaskPatch`는 제거했다.
낙관적 상태와 원격 변경을 합치는 책임은 DB 트랜잭션과 공용 sync가 가진다.

## 조회·SSR

`task.snapshot`은 날짜 범위, 프로젝트, 단건, 프로젝트 라벨을 지원한다. SQL 어댑터는
데이터와 커서를 동일한 REPEATABLE READ 트랜잭션에서 읽는다.

라우트 loader는 `TaskServerCache.preload(scope)`로 필요한 범위만 로딩한다. 이 함수도 컴포넌트와 동일한 파생 live query의
`loadSubset` 경로를 사용한다. 파생 조회 역시 DbClient에 등록하고, 구독이 없으면
라이브러리 GC가 정리한다. 요청 종료에는 파생 조회부터 정리한다. 캐시된 범위는 `loadSubset`이 동기적으로 완료해 SSR에서 다시 suspend하지 않는다.
지원하지 않는 필터는 명시적으로 실패하며 전체 데이터를 대신 다운로드하지 않는다.

- SSR router의 `dehydrate`에 원본 행·로드한 범위·동기화 커서를 싣는다.
- 브라우저 `hydrate`에서 스키마 검증 후 사용자 환경을 복원한다.
- 함수·Atom·연결은 직렬화하지 않는다. 서버에서는 SSE를 열지 않는다.
- `serverSsr.onCleanup`에서 요청의 컬렉션·타이머를 정리한다.
- 기준 날짜는 기존처럼 loader의 `now`를 사용한다.

## 자동 정리와 세션 종료

- 원본 컬렉션 `gcTime`: 5분. 마지막 원본 구독 해제 후 DB가 sync cleanup을 호출한다.
  live query 자체의 수명도 있으므로 페이지 unmount와 원본 GC를 같은 사건으로 보지 않는다.
- 범위별 캐시: 마지막 획득 해제 후 5분. 다른 범위를 계속 구독하고 있더라도 만료한
  범위 전용 행은 제거한다. 범위 해제는 서버 삭제 표식과 다르다.
- 액션은 임시 구독으로 컬렉션을 유지한다. 페이지를 떠나도 저장이 완료되고,
  성공·실패 모두에서 그 구독을 해제한다.
- 델타 동기화 실패는 `syncError`에 기록하고, 0부터 상한(3초에서 실패마다 두 배, 최대 30초) 사이에서
  무작위로 고른 시간 뒤 재시도한다(지수 백오프 + 전체 지터). 동기화가 성공하거나 원본이 모두 정리되면
  남은 재시도를 취소하고 상한을 3초로 되돌린다.
  `syncError`는 다음 동기화 성공이나 원본 정리 시 지운다.
  DB 0.9는 `ready` 이후 컬렉션을 오류 상태로 두면 쓰기가 막히므로 컬렉션 status로 표현하지 않는다.
- BFF로 가는 요청은 모두 `app/trpc.ts`의 `fetchBff`를 지나고, 저마다 30초(`BFF_REQUEST_TIMEOUT_MS`) 안에 본문까지
  받지 못하면 실패한다. 상한이 없으면 답 없는 요청 하나가 한 줄로 도는 범위 읽기와 델타, 다른 탭의 세션 갱신을 막고
  위의 재시도도 시작하지 않는다. 상한을 넘긴 쓰기는 서버에서 이미 끝났을 수 있다. 태스크와 프로젝트의 생성은 같은 id로
  다시 보내고(사용자가 다시 누를 때의 id는 아래 "생성 폼의 id"를 따른다), 태스크의 수정과 삭제는 다시 보내지 않고 실패로
  알린 뒤 다음 델타가 서버의 값을 준다. 가입이나
  비밀번호 변경 같은 인증의 쓰기는 다시 보내지 않고 델타로도 오지 않는다. SSE는 이 상한을 받지 않는다.
- SSE는 활성 sync 원본들이 공유하고, 마지막 원본 cleanup에서 닫는다. 데이터 환경을
  Context로 공급하는 것만으로 연결을 유지하지 않는다.
- 로그아웃·세션 상실·사용자 변경은 AbortController로 이전 요청·대기 액션을 차단하고,
  DB와 Query를 명시적으로 비운다. GC는 보안 경계를 대체하지 않는다.

## UI 경계와 컬렉션 내부 Query

화면은 DB live query로 서버 데이터를 읽고 이름 있는 업무 액션으로 변경한다.
`useQuery`/`useMutation`/QueryClient/tRPC를 화면에서 직접 사용하지 않는다. mutation은
entities의 액션 훅만 만들며, `mutationFn`은 항상 DB 명령이다.
Router context에도 QueryClient와 rpc를 노출하지 않으며 의존성 검사로 직접 import를 금지한다.

서버 집계와 인증은 `queryCollectionOptions`로 만든 실제 DB 컬렉션이다.
Query는 컬렉션의 전송 캐시·취소·재조회 수단이며, Query 결과를 UI Atom에 복사하지 않는다.
집계는 기존 서버 API의 전체 카운트를 사용한다. 사용자별 키를 쓰고, 업무 액션과
액션 응답이 알리지 않은 변경이 있는 SSE 델타 반영에서 내부 캐시를 무효화한다. 서버 집계는
낙관적으로 추정하지 않는다.

인증 게이트와 설정 화면은 동일한 인증 컬렉션을 사용한다. 인증 캐시의 staleTime은
15분, gcTime은 30분이다. 네트워크 장애는 오류로 전달하고 익명 사용자로 오인하지 않는다.
로그인·회원가입 액션이 사용자 데이터를 정리한 뒤 인증 원본을 갱신한다.
로그아웃·세션 상실은 진행 중인 이전 요청을 취소하고 사용자 데이터를 정리한다.
SSR에는 인증 행과 갱신 시각, 로딩한 집계 행을 직렬화하고 복원한다.
Query의 focus/reconnect 처리를 위한 구독도 데이터 환경이 생성·정리한다.

액션 실행 상태는 액션 훅이 반환하는 mutation이 소유한다. 상태는 마지막 실행 기준이므로
이전 실행의 늦은 실패가 최신 성공을 덮지 않는다. mutation용 QueryClient는 서버 캐시
Provider가 캐시 인스턴스마다 만들어 세션 간 상태가 섞이지 않는다.
액션은 오프라인이어도 바로 보낸다(`networkMode: 'always'`). 그래서 실패가 곧 화면의 오류로 돌아오고 낙관적 변경은
되돌아간다. TanStack Query의 기본(`online`)은 온라인이 될 때까지 mutation을 멈추는데, 이 QueryClient는 마운트하지
않아 이어 주는 곳이 없다. 이어 보내지도 않는다. 사용자가 떠난 뒤 계정 삭제가 나가거나, 그 사이 다른 기기에서 바뀐
값을 옛 의도로 덮을 수 있기 때문이다. 연결이 없어 실패한 액션은 사용자가 다시 누를 때와 `retryIdempotent`(생성,
1초 안에 처음을 포함해 세 번까지)만 다시 보낸다. 조회는 기본값을 쓴다(T273).
Form으로 작성하는 화면은 액션의 `mutateAsync`를 제출 함수에서 호출하고, 표시는 Form의
isSubmitting/formError를 재사용한다.

### 생성 폼의 id

서버가 만들었는데 답을 잃으면 화면은 실패로 보인다. 다시 눌렀을 때 둘이 되지 않게, 생성 폼은 `useSubmitOnce`로 보낸다(T277).

- id는 누를 때마다가 아니라 **보내는 내용마다** 하나다. 견주는 것은 화면의 값이 아니라 다듬은 뒤의 요청이다. 하나라도
  다르면 새 id다.
- id를 버리는 때는 둘이다. 성공했을 때와, 서버가 그 id를 더 쓸 수 없다고 답했을 때(태스크는 `TASK_NOT_FOUND`, 프로젝트는
  `PROJECT_NOT_FOUND`)다. 다른 실패는 앞의 요청이 만들었는지 알려 주지 않으므로 id를 그대로 둔다.
- 지워졌다는 답을 받아도 저절로 다시 만들지 않는다. 사용자가 또 눌러야 새 id로 만든다.
- 기억은 폼과 함께 사라진다. 캐시나 전역에 두면 같은 내용을 일부러 하나 더 만드는 것을 막는다.
- 생성 명령과 `TaskTransport`의 생성은 id를 반드시 받는다. 폼이 빠뜨리면 타입 검사가 막는다.
- 가입 폼도 같은 규칙으로 보낸다(T280). 이때의 id는 계정의 id가 아니라 가입 키(`signupKey`)이고, 버리는 코드는 `EMAIL_TAKEN`이다.
  서버가 키로 무엇을 하는지는 [인증 구조](../authentication-architecture.md#가입-키--답을-잃은-가입의-재시도-t280)에 있다.

## 에러

폼은 기존 `formError`를 사용한다. 오늘 토글, 상세 수정·삭제, 로그아웃은 액션 mutation의
`isError`를 표시한다. 상세 제목은 draft가 없을 때 원격 제목을 그대로 보여 주고, 작성 중이면
draft를 유지한다. 저장 실패 시 입력을 잃지 않는다.
