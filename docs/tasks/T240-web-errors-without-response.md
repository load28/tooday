# T240 — 웹이 던지는 오류에 BFF 응답과 검증한 값을 싣지 않는다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-22
- 완료: 2026-12-22

## 배경

웹 서버의 표준 오류에 BFF 응답과 입력값이 남는다. 찍는 곳은 우리 코드가 아니다.
`@tanstack/query-db-collection` 1.5.4가 `console.error('QueryCollection', error)`를 직접 부르고(`src/query-sync.ts` 1542·1904행), SSR 오류는 Start와 nitro가 찍는다. 끄는 옵션이 없다.
Node의 console은 객체를 펼쳐 찍으므로, 웹이 만드는 오류에 실린 것이 곧 로그 내용이다.

| 남던 것 | 원인 |
| --- | --- |
| 응답 헤더(`Set-Cookie` 포함), 조회 URL과 입력, 본문 | `TRPCClientError.meta`의 `response`·`responseJSON`(trpc v11.36.1 `httpLink.ts`, `internals/httpUtils.ts`) |
| JSON이 아닌 응답의 앞부분 | V8의 `SyntaxError` 메시지가 원문 조각을 담는다 |
| 스키마에 맞지 않는 태스크·프로젝트의 값 | `ValiError`의 `issues[].input`과 `message`(valibot v1.5.0 `_addIssue.ts`) |

로그 수집(T239로 남겨 둔 번호)을 준비하며 쟀을 때 나왔다. 로그를 모으기 전에 내용을 먼저 고친다.

### 원인(cause)에도 다시 실린다

설계 시안은 원래 오류의 `message`와 `cause`를 옮겼다. Node 22의 실제 `fetch`로 재니 여기에도 응답과 입력이 남았다. 그래서 원인은 이름과 코드만 옮긴다.

| 상황 | 남는 곳 | 값 |
| --- | --- | --- |
| 주소로 읽을 수 없는 `Location` | `cause.cause`(`ERR_INVALID_URL`)의 `input`·`base` | 응답 헤더 값, 요청 URL과 조회 입력 |
| 읽을 수 없는 BFF 주소 | `message`(`Failed to parse URL from …`) | 요청 URL과 조회 입력 |
| 잘못된 요청 헤더 값 | `message`(`Headers.append: "…" is an invalid header value.`) | 헤더 값 |
| `message`가 문자열이 아닌 오류 JSON | `cause`(`TRPCClientError.from`이 본문 객체를 그대로 넣는다) | 응답 본문 |

### 메시지는 화면과 HTML로 나간다

앱에 `errorComponent`가 없어 TanStack Router의 기본 오류 화면이 뜨고, "Show Error"가 `error.message`를 보여 준다(react-router 1.170.46 `CatchBoundary.tsx`).
SSR은 오류의 `message`만 HTML에 싣는다(router-core 1.171.39 `ShallowErrorPlugin.ts`). 다른 칸은 HTML로 나가지 않고 Node의 console은 찍는다.
그래서 조사에 쓰는 값은 `message`가 아니라 `meta`에만 둔다.

## 작업 내용

목적 하나: 웹이 던지는 오류를 끝까지 펼쳐 찍어도 BFF 응답과 검증한 값이 나오지 않게 한다.

1. `apps/web/src/app/response-free-errors.ts`: tRPC 링크 하나. 받은 오류에서 필요한 것만 옮긴 새 오류를 던진다.
   - BFF가 준 tRPC 오류: 메시지, 코드, `data`의 `code`·`httpStatus`·`path`·`appCode`.
   - 그 밖(연결 실패, JSON이 아닌 응답, 모양이 다른 JSON): 메시지는 언제나 `fetch failed`다. Node에서 BFF에 연결하지 못했을 때의 지금 문구와 같다.
   - 두 경우 모두 `meta`에 세 칸만 담는다. `httpStatus`, 형식을 확인한 `requestId`(`X-Request-Id`), 원인과 그 원인의 이름과 문자열 코드를 적은 `causes`(예: `TypeError ← Error(ECONNREFUSED)`).
2. `apps/web/src/app/trpc.ts`: 그 링크를 `httpLink` 앞에 둔다. 서버와 브라우저가 같은 링크를 쓴다.
3. `apps/web/package.json`에 `@trpc/server`를 직접 적는다. `observable`을 import하는데 `bunfig.toml`이 `linker = "isolated"`라 직접 선언해야 한다. 이미 `@trpc/client`의 peer로 잠긴 11.36.1이라 새로 받는 패키지는 없다.
4. `apps/web/src/shared/parse-output.ts`: 스키마에 맞지 않으면 칸 이름과 규칙 이름만 담은 오류를 던진다. `server-cache.ts`의 `dehydrate()`가 태스크와 프로젝트에, `router.tsx`의 `hydrate`가 서버에서 받은 상태에 쓴다.
5. `packages/shared/src/request-id.ts`: 요청 id의 헤더 이름과 형식 규칙을 BFF의 `logging.ts`에서 옮긴다. 웹과 BFF가 같은 규칙을 쓴다. BFF의 동작은 그대로다.
6. `CLAUDE.md` "보안"에 규칙 한 줄.

기각한 대안

- `console.error` 바꿔치기: 모든 라이브러리 출력을 가로채는 전역 부작용이고, 메시지에 든 값은 그대로 지나간다.
- 로그 수집기에서 거르기: 노드 파일과 `kubectl logs`에는 남는다.
- `meta`만 지우기: tRPC가 칸을 더하면 다시 샌다. 위 표의 `cause`도 막지 못한다.
- 원인을 메시지에 붙이기(처음 구현): 로그인하지 않은 방문자의 화면과 HTML에 내부 오류 코드가 나간다. 리뷰에서 찾아 바꿨다.
- 원인을 재귀로 모두 읽기(처음 구현): 원인이 자기 자신을 가리키면 요청이 끝나지 않는다. 두 단계만 읽으면 그런 길이 없다.

### 바뀌는 문구

BFF가 보낸 tRPC 오류의 문구와 BFF에 연결하지 못했을 때 SSR의 문구는 그대로다. 아래는 기본 오류 화면의 "Show Error"와 HTML에서 바뀐다.

| 경우 | 전 | 후 |
| --- | --- | --- |
| JSON이 아닌 응답, 빈 응답 | `Unexpected token …`(본문 앞부분 포함), `Unexpected end of JSON input` | `fetch failed` |
| 응답을 읽는 중 연결이 끊김 | `terminated` | `fetch failed` |
| 읽을 수 없는 BFF 주소 | `Failed to parse URL from …`(URL과 조회 입력 포함) | `fetch failed` |
| BFF가 tRPC 밖에서 보낸 403·500, 앞단의 JSON 오류 | `Unable to transform response from server` | `fetch failed` |
| `message`가 문자열이 아니거나 `data`가 없는 오류 JSON | `Unknown error`나 응답의 문구 | `fetch failed` |
| 브라우저에서 연결 실패·취소 | 브라우저마다 다른 문구 | `fetch failed` |
| 스키마에 맞지 않는 값 | valibot 문구(값 포함) | `<이름> 스키마에 맞지 않습니다: <칸>: <규칙>` |

바꾸지 않은 것: BFF의 동작, 재시도·세션 갱신·401 처리, 우리가 만든 화면의 문구.

## 확인한 것

### 운영 빌드 측정 (CI 임시 커밋, 운영 이미지)

`apps/web/Dockerfile`로 만든 이미지를 띄우고 가짜 표식을 단 요청과 BFF 응답을 준 뒤 컨테이너 출력 전체에서 표식을 찾았다. 같은 스크립트를 고치기 전(main `41e5e02`)과 고친 뒤에 돌렸다.

| 대상 | 고치기 전 | 고친 뒤 |
| --- | --- | --- |
| 가짜 BFF 55개 시나리오 가운데 응답·태스크 값 표식이 로그에 남은 것 | 18개(500·429·401·403의 `Set-Cookie`, 본문 앞부분, `Location`, 모양이 다른 오류 JSON, 틀린 태스크 행) | 0개 |
| `/_serverFn/<값>`의 경로 조각 | 남음 | 남음(한계) |
| BFF가 tRPC 밖에서 보낸 403·500의 로그 | HTTP 상태와 요청 id, `Set-Cookie`까지 응답 전체 | `meta: { httpStatus: 403, requestId: …, causes: 'Error' }` |
| BFF가 꺼졌을 때 `/login` 등의 HTML | `new Error("fetch failed")` | 같음. 원인의 코드, `httpStatus`, `requestId`가 없다 |
| JSON이 아닌 응답일 때의 HTML | `new Error("Unexpected token …")`에 본문 앞부분 | `new Error("fetch failed")` |
| 실제 BFF: 정상, `tasks` 테이블 없음, DB 중단, BFF 중단의 웹 로그에 남은 표식 | 0개 | 0개 |

- 대조군: 렌더 오류의 표식, BFF 500의 메시지, HTTP 상태와 요청 id는 고친 뒤에도 로그에 있다. 실제 BFF에서 `tasks` 테이블을 없앴을 때도 상태와 요청 id가 남았다.
- 틀린 태스크 행은 `task 스키마에 맞지 않습니다: date: iso_date, status: picklist`로 찍힌다.
- 실제 BFF에서 DB나 BFF가 꺼지면 웹은 아무 줄도 남기지 않는다. 그 두 시나리오의 0개는 안전하다는 근거가 아니다.
- 측정 스크립트는 앞서 만든 것에서 표식을 실행할 때 만들게 하고, 잘린 이메일 앞부분을 세고, 응답 다섯(`Location`, 문자열이 아닌 메시지, `data`가 없는 오류 JSON, BFF의 403과 500)과 HTML의 오류 문구 확인을 더했다. WebSocket 요청의 헤더 줄도 바로잡았다.

### 변이

44개가 모두 실패했다. 설계의 16개를 나눈 것, 리뷰로 고친 설계의 11개(상태·요청 id·원인을 빼기, 요청 id를 검사 없이 담기, `meta`를 한쪽에만 담기, 원인을 메시지에 붙이기, 재귀로 읽기, 링크를 서버에서만 쓰기, `hydrate`를 `v.parse`로 되돌리기, 응답을 함께 담기 등), 직접 더한 것이다.
`data` 확인을 뺀 변이는 요청이 끝나지 않아 시간 초과로 실패한다. 구독 해제와 완료를 넘기지 않는 변이는 클라이언트가 요청을 약속으로 바꾸면서 가리므로, 링크를 직접 부르는 테스트가 잡는다.

## 한계

- 우리가 만들지 않은 오류를 라이브러리가 찍는 내용은 막지 않는다. 라이브러리를 더하거나 올리면 다시 재야 한다. TanStack DB의 오류 문구에는 컬렉션 id로 사용자 id가 남는다.
- BFF가 오류 메시지에 넣은 글자는 그대로 남는다. 운영 500은 정해진 문구지만, 400의 검증 메시지에는 요청 입력 조각이 들 수 있다.
- `/_serverFn/<값>`의 경로 조각이 남는다(`createStartHandler.ts`). 앱에 서버 함수가 없고, 요청한 사람이 친 경로다.
- JSON이 아닌 응답의 HTTP 상태와 요청 id는 전에도 지금도 오류에 없다. tRPC가 JSON을 읽은 뒤에만 응답을 넘긴다. BFF 요청 로그로 확인한다.
- 브라우저에서는 요청 id가 비어 있다. BFF의 CORS가 `Retry-After`만 읽게 한다.
- loader·beforeLoad에서 난 오류는 500이어도 찍히지 않는다. BFF가 꺼진 `/login`은 서버 로그에 아무것도 남기지 않으므로 `meta`도 보이지 않는다. 다음 후보다.
- 연결 실패의 자세한 문구(주소, 포트)와 세 번째부터의 원인은 남지 않는다.
- 브라우저 콘솔에 찍히는 tRPC 오류도 같은 만큼 줄어든다. 개발 환경에서 BFF가 `data.stack`에 싣던 스택도 웹에는 남지 않으므로 BFF 로그에서 본다.
- 실제 브라우저의 콘솔과 "Show Error" 화면은 직접 보지 않았다. 화면은 라이브러리 원문과 SSR HTML로 확인했다.

## 완료 기준

- [x] 실제 HTTP 서버와 `createTrpc()`로 만든 클라이언트에서, 던진 오류를 끝까지 펼쳐도 표식이 없다. 같은 응답을 링크 없이 받으면 표식이 보인다(대조군)
- [x] 실제 컬렉션이 `console.error`로 찍은 내용에 표식이 없고, 메시지와 오류 코드는 있다
- [x] BFF가 tRPC 밖에서 보낸 403·500도 HTTP 상태와 요청 id가 로그에 남고, HTML에는 나가지 않는다
- [x] 412 커서 만료, 멱등 쓰기 재시도, 취소, 성공 값이 그대로다
- [x] 변이가 모두 실패한다
- [x] 운영 빌드에서 가짜 표식으로 다시 재서 0건이다(한계에 적은 `/_serverFn/` 제외)
- [x] 임시 커밋 되돌림(PR의 CI 결과는 PR에서 확인한다)

## 대화 기록

> **사용자**: 주간한도 85프로까지 회차를 계속해라
>
> **Claude(개발)**: 설계에 동의하고 구현을 시작합니다. 한 곳만 다르게 합니다. 원래 오류를 `cause`로 옮기지 않고, 원인의 이름과 코드만 새 메시지에 적습니다.
>
> 시안처럼 `cause: error.cause`와 `error.message`를 그대로 옮기면 응답과 입력값이 다시 실립니다. Node 22의 실제 `fetch`로 쟀습니다.
>
> - **잘못된 리다이렉트:** `cause.cause`(ERR_INVALID_URL)에 응답의 `Location` 값과 요청 URL의 조회 입력이 남습니다.
> - **잘못된 주소:** 메시지가 `Failed to parse URL from <URL 전체>`입니다.
> - **잘못된 헤더 값:** 메시지에 헤더 값이 그대로 들어갑니다.
> - **`message`가 문자열이 아닌 오류 JSON:** tRPC 11.36.1의 `TRPCClientError.from`이 응답 본문 객체를 통째로 `cause`에 넣습니다(원문으로 확인).
>
> `ECONNREFUSED` 같은 코드는 메시지에 남아 원인 조사는 그대로 됩니다. 웹 코드에 `cause`를 읽어 분기하는 곳은 없습니다. 같은 이유로 `shape`도 통째로 옮기지 않고 메시지, 코드, `data`의 `code`·`httpStatus`·`path`·`appCode`만 옮깁니다.

> **Claude(코디네이터, 아키텍처 전달)**: #255 아키텍처 대조 결과를 전합니다. 코드는 설계의 목적과 맞고, cause를 옮기지 않고 정해진 칸만 옮긴 방식이 시안보다 낫다고 합니다. 401 처리, 재시도, 취소 구분, 화면 문구에 영향이 없다고 확인했습니다. 근거는 아키텍처의 PR 코멘트에 있습니다.
>
> 고칠 것은 하나입니다. 태스크 문서의 대화 기록에 사용자 발화 한 줄만 있습니다. 저장소 규칙대로, cause를 옮기지 않기로 한 의견과 그 답을 원문으로 넣어야 한다고 합니다. 저장소의 규칙 문서와 최근 태스크 문서의 꼴을 확인하고 맞춰 주세요. 참고로 그 의견에 대한 제 판단은 "PR의 목적에 맞아 그대로 진행"이었고, 아키텍처는 이견이 없었습니다. [중략]

> **Claude(코디네이터, 리뷰 전달)**: #255 리뷰 결과가 나왔습니다(필수 2, 권장 3). [중략]
> - R1 필수: BFF가 직접 보내는 403·500 같은 오류에서 HTTP 상태와 요청 id가 사라짐
> - R2 필수: BFF가 꺼지면 /login HTML과 Show Error에 원인 이름·코드가 붙은 메시지가 보여 "화면과 문구는 그대로"가 사실과 다름
> - S1: CLAUDE.md 규칙과 router.tsx 95행 브라우저 v.parse가 어긋남
> - S2: 링크를 서버에서만 쓰는 변이가 살아남음
> - S3: 원인이 자기 자신을 가리키면 요청이 끝나지 않음
> 리뷰 제안은 메시지에는 정해진 문구만 두고, 원인의 이름·코드와 HTTP 상태를 오류의 별도 칸에 담는 것입니다. [중략]
>
> **Claude(개발)**: #255 리뷰 5건에 모두 동의합니다. 화면 문구가 그대로라고 적은 것은 제 확인이 틀렸습니다. 구현과 push는 하지 않고 아키텍처의 답을 기다리겠습니다.
>
> - **R1(동의):** BFF의 `errorResponse`는 `code`가 문자열이라 tRPC 꼴로 읽히지 않습니다. HTTP 상태와 요청 id를 둘 다 남기는 쪽을 제안합니다. 런북이 요청 id로 로그를 잇기 때문입니다. 요청 id는 BFF와 같은 형식 검사를 통과할 때만 담고, 규칙은 `packages/shared` 한 곳에 두면 됩니다. HTML 502처럼 JSON이 아닌 응답은 tRPC가 상태를 넘기지 않아 전처럼 없습니다.
> - **R2(동의):** 원문을 확인했습니다. SSR은 `message`만 HTML에 싣고, 기본 오류 화면도 `message`를 보여 줍니다. 메시지는 정해진 문구만 두고, 원인의 이름과 코드, HTTP 상태, 요청 id는 `meta`에 담겠습니다. 문구가 `fetch failed`에서 바뀐다는 점은 문서와 PR 설명에 적겠습니다.
> - **S1(동의):** 규칙을 좁히지 않고 `router.tsx` 95행도 `parseOutput`으로 바꾸겠습니다. 실패하면 던지는 동작은 같습니다.
> - **S2(동의):** `window`가 있는 환경의 테스트를 하나 더합니다.
> - **S3(동의, 방법만 다르게):** 순환을 검사하는 대신 재귀를 없애고 원인과 그 원인, 두 단계만 읽겠습니다. Node `fetch`의 연결 오류 코드는 둘째 단계에 있었습니다. 더 깊은 원인은 남지 않습니다.
>
> 아키텍처가 정할 것은 `meta`에 담을 칸(상태, 요청 id, 원인)과 요청 id 규칙을 `packages/shared`로 옮길지입니다. 옮기면 BFF 파일도 하나 바뀝니다.

> **Claude(코디네이터, 아키텍처 전달)**: #255 설계 변경이 정해졌습니다. [중략]
>
> 1. 오류의 meta에 httpStatus, requestId, causes 세 칸만 담습니다. BFF의 tRPC 오류와 읽지 못한 응답 모두에 담습니다. causes는 "TypeError ← Error(ECONNREFUSED)" 꼴 문자열입니다. requestId는 BFF와 같은 형식 검사를 통과할 때만 담고, 규칙은 packages/shared로 옮깁니다(BFF 동작은 그대로, #254와 파일이 겹치지 않음).
> 2. 개발 의견과 다른 점은 문구입니다. 읽지 못한 응답의 message는 새 문구가 아니라 언제나 "fetch failed"로 둡니다. BFF가 꺼졌을 때의 화면과 HTML이 지금과 같아집니다. 모양이 틀린 응답의 "Unexpected token …"과 브라우저마다 다르던 연결 실패 문구가 "fetch failed"로 바뀌는 점은 문서와 PR 설명에 적습니다.
> 3. S1은 router.tsx 95행도 parseOutput으로, S2는 window가 있는 환경의 테스트 추가, S3은 원인과 그 원인 두 개만 읽기로, 모두 개발 의견과 같습니다.
> 4. CLAUDE.md 문장도 노트대로 바꿉니다. 한계 세 가지(JSON이 아닌 응답의 HTTP 상태, 브라우저에서 요청 id, BFF가 꺼진 /login은 서버 로그에 아무것도 안 찍힘)를 문서에 적습니다. [중략]
>
> **Claude(개발)**: 설계 동의합니다. 노트의 "리뷰로 고친 설계"대로 구현합니다. 읽지 못한 응답의 문구를 `fetch failed`로 두는 것도 화면과 HTML이 지금과 같아지므로 제 안보다 낫습니다.

## 작업 로그

- 2026-12-22: 태스크를 만들고 링크·`parseOutput`·테스트를 작성했다. 작업 환경에는 `node_modules`가 없어 CI 임시 커밋으로 검증한다.
- 2026-12-22: 설계에서 원인을 옮기는 방법만 바꿨다(위 "원인(cause)에도 다시 실린다"). 근거를 스레드에 적고 진행했다.
- 2026-12-22: CI 임시 커밋에서 typecheck, lint:deps, 웹 테스트 전체, 변이 35개, 운영 빌드 측정을 돌렸다. 첫 실행에서 biome 서식 1건과 측정 기준 커밋 오타를 고쳐 다시 돌렸다. 확인한 뒤 임시 워크플로와 스크립트를 되돌렸다.
- 2026-12-22: 리뷰의 필수 2건과 권장 3건을 고친 설계대로 반영했다. CI 임시 커밋에서 biome, typecheck, lint:deps, 웹 테스트 전체, BFF의 로그·보안 이벤트 테스트, 변이 44개, 운영 빌드 측정을 다시 돌리고 되돌렸다.
