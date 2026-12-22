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

## 작업 내용

목적 하나: 웹이 만들어 던지는 오류를 끝까지 펼쳐 찍어도 BFF 응답과 검증한 값이 나오지 않게 한다.

1. `apps/web/src/app/response-free-errors.ts`: tRPC 링크 하나. 받은 오류에서 필요한 것만 옮긴 새 오류를 던진다.
   - BFF가 준 tRPC 오류: 메시지, 코드, `data`의 `code`·`httpStatus`·`path`·`appCode`.
   - 그 밖(연결 실패, JSON이 아닌 응답, 모양이 다른 JSON): 정해진 문구 뒤에 원인들의 이름과 문자열 코드만 적는다. 예: `BFF 응답을 읽지 못했습니다 ← TypeError ← Error(ECONNREFUSED)`.
2. `apps/web/src/app/trpc.ts`: 그 링크를 `httpLink` 앞에 둔다. 서버와 브라우저가 같은 링크를 쓴다.
3. `apps/web/package.json`에 `@trpc/server`를 직접 적는다. `observable`을 import하는데 `bunfig.toml`이 `linker = "isolated"`라 직접 선언해야 한다. 이미 `@trpc/client`의 peer로 잠긴 11.36.1이라 새로 받는 패키지는 없다.
4. `apps/web/src/shared/parse-output.ts`: 스키마에 맞지 않으면 칸 이름과 규칙 이름만 담은 오류를 던진다. `server-cache.ts`의 `dehydrate()`가 태스크와 프로젝트에 쓴다.
5. `CLAUDE.md` "보안"에 규칙 한 줄.

기각한 대안

- `console.error` 바꿔치기: 모든 라이브러리 출력을 가로채는 전역 부작용이고, 메시지에 든 값은 그대로 지나간다.
- 로그 수집기에서 거르기: 노드 파일과 `kubectl logs`에는 남는다.
- `meta`만 지우기: tRPC가 칸을 더하면 다시 샌다. 위 표의 `cause`도 막지 못한다.

바꾸지 않은 것: BFF, `packages/shared`, `router.tsx`의 hydrate `v.parse`(브라우저에서만 돈다), 재시도·세션 갱신·401 처리, 화면과 문구.

## 확인한 것

### 운영 빌드 측정 (CI 임시 커밋, 운영 이미지)

`apps/web/Dockerfile`로 만든 이미지를 띄우고 가짜 표식을 단 요청과 BFF 응답을 준 뒤 컨테이너 출력 전체에서 표식을 찾았다. 같은 스크립트를 고치기 전(main `41e5e02`)과 고친 뒤에 돌렸다.

| 대상 | 고치기 전 | 고친 뒤 |
| --- | --- | --- |
| 가짜 BFF 51개 시나리오 가운데 응답·태스크 값 표식이 남은 것 | 14개(500·429·401의 `Set-Cookie`, 본문 앞부분, `Location`, 모양이 다른 오류 JSON, 틀린 태스크 행) | 0개 |
| `/_serverFn/<값>`의 경로 조각 | 남음 | 남음(한계) |
| 실제 BFF: 정상, `tasks` 테이블 없음, DB 중단, BFF 중단에서 웹 출력 | 0개 | 0개 |

- 대조군: 렌더 오류의 표식과 BFF 500의 메시지는 고친 뒤에도 출력에 있다.
- 고친 뒤 500은 메시지, `code`, `httpStatus`, `path`로, 틀린 태스크 행은 `task 스키마에 맞지 않습니다: date: iso_date, status: picklist`로 찍힌다.
- 실제 BFF에서 DB나 BFF가 꺼지면 웹은 아무 줄도 남기지 않는다. 그 두 시나리오의 0개는 안전하다는 근거가 아니다.
- 측정 스크립트는 앞서 만든 것에서 표식을 실행할 때 만들게 하고, 잘린 이메일 앞부분을 세고, 원인에 다시 실리는 응답 셋(`Location`, 문자열이 아닌 메시지, `data`가 없는 오류 JSON)을 더했다. WebSocket 요청의 헤더 줄도 바로잡았다.

### 변이

35개가 모두 실패했다. 설계의 16개를 나누고, 원인의 메시지를 적기·첫 원인만 적기·코드를 버리기·`shape`이나 `data`를 통째로 옮기기·`data`의 칸을 하나씩 빼기·`data` 확인을 빼기·첫 문제만 적기·스키마 결과 대신 원래 값을 돌려주기를 더했다.
`data` 확인을 뺀 변이는 요청이 끝나지 않아 시간 초과로 실패한다. 구독 해제와 완료를 넘기지 않는 변이는 클라이언트가 요청을 약속으로 바꾸면서 가리므로, 링크를 직접 부르는 테스트가 잡는다.

## 한계

- 우리가 만들지 않은 오류를 라이브러리가 찍는 내용은 막지 않는다. 라이브러리를 더하거나 올리면 다시 재야 한다. TanStack DB의 오류 문구에는 컬렉션 id로 사용자 id가 남는다.
- BFF가 오류 메시지에 넣은 글자는 그대로 남는다. 운영 500은 정해진 문구지만, 400의 검증 메시지에는 요청 입력 조각이 들 수 있다.
- `/_serverFn/<값>`의 경로 조각이 남는다(`createStartHandler.ts`). 앱에 서버 함수가 없고, 요청한 사람이 친 경로다.
- JSON이 아닌 응답의 HTTP 상태는 전에도 지금도 오류에 없다. BFF 요청 로그로 확인한다.
- loader·beforeLoad에서 난 오류는 500이어도 찍히지 않는다. 다음 후보다.
- 연결 실패의 자세한 문구(주소, 포트)는 이제 남지 않고 코드만 남는다.
- 브라우저 콘솔에 찍히는 tRPC 오류도 같은 만큼 줄어든다. 개발 환경에서 BFF가 `data.stack`에 싣던 스택도 웹에는 남지 않으므로 BFF 로그에서 본다. 화면에는 이 메시지를 쓰지 않는다.

## 완료 기준

- [x] 실제 HTTP 서버와 `createTrpc()`로 만든 클라이언트에서, 던진 오류를 끝까지 펼쳐도 표식이 없다. 같은 응답을 링크 없이 받으면 표식이 보인다(대조군)
- [x] 실제 컬렉션이 `console.error`로 찍은 내용에 표식이 없고, 메시지와 오류 코드는 있다
- [x] 412 커서 만료, 멱등 쓰기 재시도, 취소, 성공 값이 그대로다
- [x] 변이가 모두 실패한다
- [x] 운영 빌드에서 가짜 표식으로 다시 재서 0건이다(한계에 적은 `/_serverFn/` 제외)
- [x] 임시 커밋 되돌림(PR의 CI 결과는 PR에서 확인한다)

## 대화 기록

> **사용자**: 주간한도 85프로까지 회차를 계속해라

## 작업 로그

- 2026-12-22: 태스크를 만들고 링크·`parseOutput`·테스트를 작성했다. 작업 환경에는 `node_modules`가 없어 CI 임시 커밋으로 검증한다.
- 2026-12-22: 설계에서 원인을 옮기는 방법만 바꿨다(위 "원인(cause)에도 다시 실린다"). 근거를 스레드에 적고 진행했다.
- 2026-12-22: CI 임시 커밋에서 typecheck, lint:deps, 웹 테스트 전체, 변이 35개, 운영 빌드 측정을 돌렸다. 첫 실행에서 biome 서식 1건과 측정 기준 커밋 오타를 고쳐 다시 돌렸다. 확인한 뒤 임시 워크플로와 스크립트를 되돌렸다.
