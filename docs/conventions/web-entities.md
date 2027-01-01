# web 레이어 — 공용 도메인 데이터 경계

## 점진 채택

FSD 전체를 도입하지 않는다. 도메인 공용 코드의 자리는 `entities`이며, 화면은
`features`, 조립은 `routes`와 router 진입점이 담당한다.

T040에서 entities의 책임을 순수 모델·상수에서 공용 컬렉션·액션·동기화까지 확장한다.
같은 Task를 오늘·상세·프로젝트 feature가 함께 읽고 변경하므로, 한 feature가 다른
feature의 캐시를 수정하게 하는 것보다 이 경계에 소유권을 모으는 것이 적합하다.

## 의존 방향

- `routes` / router 조립 → `features` → `entities` → `shared`.
- `app`은 통신·인증 등 앱 인프라를 제공하며 entities를 import하지 않는다.
- `src` 안에서 `app`을 import하는 곳은 `routes`와 `src` 바로 아래의 조립 파일(`router.tsx`, `start.ts`, `server.ts`)이다.
  features·entities·shared·styles와 새로 만드는 폴더는 import하지 않는다. 필요한 통신은 포트로 받는다.
- entities는 features·routes를 import하지 않는다.
- feature 간 직접 import, entity 간 직접 import는 계속 금지한다.
- Task와 Project는 현재 서버도 함께 다루는 task 도메인 안에서 관리한다. 가상의
  company 계층이나 범용 데이터 프레임워크를 추가하지 않는다.

위의 import 금지는 `.dependency-cruiser.cjs`의 규칙이 막는다. 테스트 파일은 검사하지 않는다.

## 파일별 책임

| 위치 | 책임 |
| --- | --- |
| `entities/auth/server-cache.ts` | 인증 Query·로그인/회원가입/로그아웃 액션·SSR 복원 |
| `entities/auth/session-view.ts` | 인증 Query를 구독하는 DB 뷰. 로그인한 화면의 코드에 든다(T354) |
| `entities/auth/session-query.ts` | 인증 Query의 모양과 행의 스키마 |
| `entities/auth/context.tsx` | 인증 서버 조회와 변경 명령만 별도로 공급 |
| `entities/task/summaries.ts` | 서버 전체 집계 DB·캐시 갱신 |
| `shared/command-mutation.ts` | DB 명령을 mutation으로 감싸는 공용 훅 (`useCommandMutation`) |
| `shared/submit-once.ts` | 생성 폼이 보내는 내용마다 id를 하나씩 기억하는 공용 훅 (`useSubmitOnce`) |
| `entities/task/row-actions.ts` | 한 화면에서 고치는 여러 업무의 도는 중과 실패를 업무마다 모으는 공용 훅 (`useTaskRowActions`) |
| `entities/task/status.ts` | 순수 표시 상수 |
| `entities/task/ports.ts` | 인증 구현을 모르는 통신 인터페이스 |
| `entities/task/server-cache.ts` | 사용자별 DB: 컬렉션과 조회식 열기, SSR로 넘기기, 정리와 아래 모듈의 조립 |
| `entities/task/task-sync.ts` | 서버와 맞추기: 언제 무엇을 묻고, 그 답과 액션의 답을 어떤 순서로 넣을지 |
| `entities/task/source-rows.ts` | 서버의 답(델타, 스냅샷)으로 업무와 프로젝트의 어느 행을 넣고 뺄지 |
| `entities/task/held-scopes.ts` | 화면이 잡은 범위: 처음 받기, 함께 쓰기, 놓은 뒤 버리기 |
| `entities/task/open-collection.ts` | 컬렉션 열기: 처음 읽기가 실패해 멈췄으면 새로 읽음 |
| `entities/task/synced-rows.ts` | 서버에서 받은 행과 그 순서를 기억하고 컬렉션에 반영 |
| `entities/task/change-feed.ts` | 변경을 언제 받아 올지: 구독, 신호 모으기, 이어 읽기, 재시도, 마지막 실패 |
| `entities/task/aggregates.ts` | 두 집계(프로젝트 집계, 인사이트)를 언제 다시 읽을지: 이미 알린 변경의 기록, 무효화, 정리 |
| `entities/task/aggregate-reads.ts` | 두 집계를 한 번에 하나씩 읽기: 읽는 중에 온 무효화를 그 요청이 끝날 때까지 미룸 |
| `entities/task/commands.ts` | 업무 의도, 낙관적 트랜잭션, 서버 응답 확정 |
| `entities/task/scope.ts` | 범위 종류마다 캐시 키, 메모리 판정, 조회 조건, 그 조건을 범위로 되읽기. 종류를 더할 때는 `TASK_SCOPE_KINDS` 한 곳에 적는다(T410) |
| `entities/task/queries.ts` | 공용 Task 조회식 |
| `entities/task/cache-session.ts` | router / SSR 요청 단위의 사용자 환경 |
| `entities/task/hydration.ts` | SSR이 넘기는 업무 데이터의 스키마 |
| `entities/task/context.tsx` | 서버 조회와 변경 명령만 별도로 공급 |
| `features/*/*-store.tsx` | 페이지 UI Atom의 생성·공급 |
| `features/sync/sync-error-notice.tsx` | 첫 로드 이후 동기화 실패 안내 (`useTaskSyncError`) |
| `app/trpc.ts`, `app/task-events.ts` | 기존 인증을 통한 tRPC·SSE 전송. 업무와 계정 보호 요청은 화면의 계정을 밝힌다(T297) |
| `app/bff-fetch.ts` | BFF의 주소와 요청 하나: 응답 상한, 쿠키를 바꾸는 요청의 차례 |
| `app/refresh-session.ts` | 세션 갱신: 하나만 보내기, 겹친 갱신의 재시도, 세션 상실과 알 수 없음의 구분 |
| `app/ssr-headers.ts` | SSR이 브라우저의 요청에서 BFF로 넘기는 헤더, 그 요청에 인증 쿠키가 올 수 있는지의 판단(T394) |
| `app/import-or-reload.ts` | 지금 필요한 코드를 받고, 못 받으면 문서를 한 번 새로 열기 |
| `router.tsx`, `routes/_app` | 포트 주입·인증 경계·SSR 복원 |
| `routes/_app/-signed-in.tsx` | 로그인한 화면의 틀과 그 화면의 캐시를 만드는 코드 |

페이지 Context에는 안정적인 Atom 객체를 넣는다. DB 데이터는 페이지 Atom에 복제하지
않으며, 컴포넌트 하나에서만 쓰는 상태나 기존 Form은 필요 없이 옮기지 않는다.
상세 페이지의 상태 Provider는 업무/프로젝트 ID를 key로 사용해 소유 대상 변경 시 초기화한다.

자세한 동작과 수명은 [web-cache-policy.md](web-cache-policy.md)를 따른다.

T041에서 UI는 DB·Store·업무 액션만 사용한다. features는 Query와 tRPC 라이브러리를 직접 import하지 않는다.

## 이름과 제한된 책임

- `server-cache.ts` / `createTaskServerCache`, `createAuthServerCache`: 서버 데이터 캐시의 수명과 조립. 화면에서 직접 import하지 않는다.
- `task-sync.ts` / `createTaskSync`: 서버에 언제 무엇을 묻고 그 답을 어떤 순서로 넣을지 정한다. 커서, 범위, 신호, 만료 뒤 다시 맞추기, 도는 액션과의 겹침을 안다. 컬렉션을 만들고 여는 일과 SSR로 넘기는 일은 모른다. `server-cache.ts`가 `taskSource`와 `projectSource`를 컬렉션에 꽂고, 액션을 `whileActing`으로 감싸고, 액션의 답을 `confirm*`으로 넘긴다(T316).
- `source-rows.ts` / `createSourceRows`: 서버의 답 하나로 업무와 프로젝트의 어느 행을 넣고 뺄지만 정한다. 언제 묻는지, 커서를 어디까지 옮길지는 모른다. `applyDelta`는 지운 행을 빼고 바뀐 행을 넣는다. 처음 보는 업무는 `acceptsNew`가 받아들일 때만 넣는다. `applySnapshots`는 물은 범위의 답을 넣고, 묻기 전에 `heldIn`으로 고른 행 가운데 답에 없는 것을 뺀다(T316). 프로젝트는 답이 모두 마지막으로 들은 자리보다 앞의 것이면 빼지 않고 델타에 맡긴다(T333).
- `synced-rows.ts` / `createSyncedRows`: 컬렉션 하나에 서버 행을 넣고 뺀다. 행마다 `stamp`(서버가 정한 순서)를 기억한다. 있는 행은 더 새 것만, 없는 행은 같은 stamp부터 받는다. 행을 빼거나 `acceptsNew`가 받지 않은 때에도 들은 stamp는 `detach`까지 남아, 늦게 온 옛 답이 행을 되살리지 않는다(T333). `attach`는 컬렉션에 남아 있던 행을 함께 받은 행으로 바꾼다. 앞의 읽기가 실패한 컬렉션에는 그때의 행이 남아 있기 때문이다(T300). 서버가 지운 행은 지워진 stamp와 함께 `remove`로 뺀다. 화면 범위에서 벗어났거나 스냅샷에 없는 업무는 `refs`로 골라 `forget`으로 뺀다. 이때는 새로 들은 stamp가 없어 같은 행이 다시 들어올 수 있다. 고른 뒤에 바뀐 행은 빼지 않는다(T305). 넣고 빼는 것은 저장이 도는 중에도 바로 보인다. 저장 자신의 답은 `applyWithSave`로 넣어 그 저장이 끝날 때 함께 보이고, 끝난 뒤에 `showHeld`를 불러 다른 저장이 붙잡고 있던 것도 보인다(T313). 무엇을 stamp로 쓸지는 `source-rows.ts`와 `task-sync.ts`가, 언제 부를지는 `task-sync.ts`가 정한다.
- `held-scopes.ts` / `createHeldScopes`: 어떤 범위를 받아 두었고 언제 버릴지만 정한다. 행도 커서도 모른다. `hold`는 범위를 잡는다. 받아 둔 범위면 `ready`가 `true`이고, 아니면 한 번만 받아 그 약속을 준다. 잡은 쪽은 `release`를 한 번 부른다. 모두 놓으면 `gcTime` 뒤에 버리고 `onExpire`로 알린다. `loaded`는 다 받은 범위의 목록이고, `covers`는 받는 중인 범위까지 쳐서 그 업무가 드는지 답한다. `clear`는 모든 범위와 타이머를 비우고, 그 뒤에 온 답은 쓰지 않는다. 받기(`fetch`), 넣기(`install`), 버린 뒤의 행 정리(`onExpire`)는 `task-sync.ts`가 준다. 범위끼리 기다리지 않고 저마다 받는다(T306). 다 넣은 뒤에 받았다고 남긴다. `readPendingAgain`은 받는 중이던 범위가 답을 넣은 뒤 한 번 더 받게 한다. 커서가 만료돼 다시 맞춘 뒤에 부른다. 다시 맞추기가 받는 중인 범위의 답을 기다리면 멈춘 화면이 열린 화면을 붙잡기 때문이다. 받았다는 표시는 받기를 시작한 항목이 아니라 그 범위를 지금 잡고 있는 항목에 남긴다. 넣는 사이에 버려졌다 다시 잡혀도 넣은 행은 그 항목이 덮는다. 세션을 끝낼 때는 원본을 정리한 뒤에 `clear`를 부른다. 먼저 비우면 그 사이에 끝난 액션의 행 정리가 모든 업무를 원본에서 뺀다.
- `change-feed.ts` / `createChangeFeed`: 변경을 언제 받아 올지만 정한다. 태스크도 커서도 모른다. `connect`는 신호를 구독만 한다. 접속 직후의 따라잡기는 BFF가 SSE 연결마다 처음 보내는 `change` 신호로 한다(T409). 신호나 재시도로 당기다 실패하면 `error`에 남기고 간격을 늘려 다시 시도한다. 계정이 바뀌어 거절된 것은 남기기만 하고 다음 신호를 기다린다(T297). 직접 부른 `pull`의 실패는 부른 쪽에만 알린다. `pullOrRetry`는 신호가 온 것과 똑같이 당기고, 실패하면 다시 시도한다. 도는 중에 온 신호는 모아서 한 번 더 읽는다. `disconnect`는 구독, 재시도, 오류를 모두 지운다. 도는 중인 당기기는 멈추지 않는다. 그 당기기가 나중에 실패해도 재시도가 걸리지 않게, 부르는 쪽이 먼저 `canPull`을 거짓으로 만든다. 당겨도 되는지(`canPull`), 쪽 하나를 읽어 반영하는 일(`readPage`), 당기기가 성공하든 실패하든 끝난 뒤에 한 번 할 일(`onPulled`)은 `task-sync.ts`가 준다.
- `sync-cursor.ts` / `createSyncCursor`: 델타를 어느 자리부터 받을지만 정한다. 커서는 원본에 든 답 가운데 가장 이른 자리다(T306). `installed`는 스냅샷을 넣었다고 알리고, 커서가 뒤로 물러났으면 `true`를 준다. 그때는 부르는 쪽이 다시 당긴다. `advance`는 델타 한 쪽을 읽는 일을 감싼다. 끝나면 읽은 데까지 나아가되, 읽는 사이에 넣은 스냅샷보다 앞서지 않고, 더 당길 것이 남았는지 답한다. 읽기가 실패하면 나아가지 않는다.
- `aggregates.ts` / `createTaskAggregates`: 서버가 계산한 두 집계를 언제 다시 읽을지만 정한다. 화면의 행도 커서도 모른다. 이미 알린 변경을 기억해 두고, 델타에 모르던 변경이 있을 때만 다시 읽는다. 업무는 액션과 델타가 알린 `version`을, 프로젝트는 내가 만든 것의 `syncSeq`만 기억한다. `reportTask`와 `reportProject`는 서버가 확정한 내 액션을 알리고 바로 다시 읽는다. `noteDelta`는 델타 한 쪽을 받았다고 알린다. 모르던 변경이 있는지 먼저 보고 그다음 버전을 적는다. 순서를 뒤집으면 모든 업무 변경이 이미 아는 것이 되어 다시 읽지 않는다. `refreshIfOutdated`는 이어받기가 끝나면 실패했더라도 부른다. 모르던 변경이 있었으면 한 번만 다시 읽는다. `invalidate`는 기억한 것과 견주지 않고 다시 읽는다. 커서가 만료되어 스냅샷으로 다시 맞춘 뒤에 쓴다. 언제 무엇을 부를지는 `task-sync.ts`가 정한다.
- `aggregate-reads.ts` / `createAggregateReads`: 집계 요청을 `read`로 감싸 지금 읽는 중인 것을 기억한다. `invalidate`는 읽는 중이 아닌 것만 바로 다시 읽게 하고, 읽는 중인 것은 요청이 끝난 뒤에 다시 읽게 한다. 무엇이 바뀌었는지, 언제 무효화할지는 모른다. 재시도와 연결 끊김은 TanStack Query에 맡긴다.
- `commands.ts` / `createTaskCommands`: 서버에 반영하는 도메인 변경. 클라이언트 Store의 값 변경과 구분한다.
- `submit-once.ts` / `useSubmitOnce`: 아직 성공하지 않은 내용의 id만 기억하고, 그 id를 실어 보내는 일을 부른다. 무엇을 보내는지는 모른다. id를 더 쓸 수 없다는 오류 코드는 폼이 준다.
- `cache-session.ts` / `createTaskCacheSession`: 사용자 변경 시 Task 서버 캐시 교체·정리. 로그인 세션 자체를 관리하지 않는다. 캐시를 만드는 함수는 라우터가 코드를 받은 뒤 `provideCache`로 건넨다(T354).
- `date-navigation-store.tsx`, `status-filter-store.tsx`, `detail-sheet-store.tsx`: 각 페이지의 날짜 선택·프로젝트 상태 필터·상세 시트 선택만 소유한다. `command-mutation.ts`는 DB 명령 실행을 mutation으로 감쌀 뿐 결과 데이터를 보관하지 않는다 — 대기·오류는 mutation 상태가 소유한다.
