# T096 — 요청 ID 형식 검사를 한 곳에서

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-11
- 완료: 2026-12-11

## 배경

클라이언트가 보낸 `X-Request-Id`는 로그에 그대로 찍히므로 형식이 안전할 때만 받는다. 그런데 같은 정규식
`/^[A-Za-z0-9._-]{8,64}$/`가 두 곳에 따로 있었다. `apps/bff/src/platform/logging.ts`의 `REQUEST_ID_PATTERN`
(`resolveRequestId`)과 `apps/bff/src/platform/security-events.ts`의 `VALID_REQUEST_ID`(`requestIdOf`)다.
둘은 같은 로그 주입 방지 규칙인데, 한쪽만 바뀌어도 아무도 알아채지 못한다.

## 작업 내용

- logging.ts에 `acceptRequestId(incoming: string | undefined): string | undefined`를 둔다. 형식이 맞으면 값을,
  아니면 `undefined`를 돌려준다.
- `resolveRequestId`는 `acceptRequestId(incoming) ?? crypto.randomUUID()`가 된다.
- `requestIdOf`의 헤더 대체 경로는 `acceptRequestId(c.req.header(REQUEST_ID_HEADER))`가 되고, `VALID_REQUEST_ID`를 지운다.
- `requestIdOf` 테스트 3개를 더한다: 컨텍스트 값이 헤더보다 먼저, 형식이 맞는 헤더는 받음, JSON을 깨는 위조 헤더는 거부.
  개행을 섞은 헤더는 Fetch 표준 `Headers`가 요청을 만들 때 이미 거부하므로(`TypeError`), 이 경로에서 도달할 수 있는
  위조 값인 `abcdefgh"}`로 시험한다. 개행 값은 `resolveRequestId` 테스트가 계속 덮는다.

바뀌지 않는 것:

- 받고 거부하는 값이 같다. 빈 문자열은 원래도 8자 미만이라 거부됐다.
- `requestIdOf`는 여전히 컨텍스트 값을 헤더보다 먼저 쓴다.
- `c.get('requestId' as never)`는 그대로 둔다. 앱 전체 Hono env 설계에 속한 일이다.
- security-events.ts는 원래도 logging.ts에서 `REQUEST_ID_HEADER`를 가져오므로 새 의존이 생기지 않는다.

근거:

- OWASP Logging Cheat Sheet: 다른 신뢰 영역에서 온 이벤트 데이터는 로그에 남기기 전에 검증한다.
  https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html
- 이 저장소의 [type-safety.md](../conventions/type-safety.md) "단일 선언, 파생 사용".
- WHATWG Fetch 표준: 헤더 값에 CR·LF를 허용하지 않는다. https://fetch.spec.whatwg.org/#header-value

## 완료 기준

- [x] `rg '\{8,64\}' apps/bff/src` 결과가 테스트가 아닌 코드에서 한 곳
- [x] bff `tsc --noEmit`, `bun test src/platform/logging.test.ts src/platform/security-events.test.ts`(20개),
  `lint:deps`, `biome check` 통과
- [x] `acceptRequestId`가 형식 검사를 건너뛰면 새 `requestIdOf` 위조 헤더 테스트가 실패한다

## 대화 기록

> **Claude**: 주간 사용량이 12%라서 9회차를 바로 시작했습니다. 이번에도 새 아키텍처 세션이 PR 2개를 설계하고 있습니다.
>
> **Claude**: 9회차 설계가 나와서 새 개발 세션 두 곳에 넘겼습니다.
>
> - **T096:** 요청 ID 형식을 검사하는 같은 정규식이 bff의 두 파일에 따로 있습니다. 이 규칙을 한 곳에 두고 함께 씁니다.
> - **T097:** 웹의 form.ts에 섞여 있는 tRPC 에러 판별 함수를 별도 모듈로 옮깁니다. form.ts에는 폼 헬퍼만 남깁니다.
>
> [중략]
>
> **Claude**: 설계에 그대로 동의하고, 바로 구현을 시작합니다.
>
> - **중복 확인:** 같은 정규식이 logging.ts의 `REQUEST_ID_PATTERN`과 security-events.ts의 `VALID_REQUEST_ID` 두 곳에만 있습니다.
> - **동작 동일:** 빈 문자열은 지금도 8자 미만이라 거부됩니다. 그래서 `header &&` 조건을 빼도 결과가 같습니다.
> - **의존 방향:** security-events.ts는 이미 logging.ts에서 `REQUEST_ID_HEADER`를 가져오므로 새 의존이 생기지 않습니다.
>
> **Claude**: T096은 개발이 설계에 그대로 동의해서 구현을 시작했습니다.

## 작업 로그

- 2026-12-11: 요청 ID 형식 검사를 logging.ts의 `acceptRequestId` 하나로 모으고 `VALID_REQUEST_ID`를 지웠다. `requestIdOf`
  테스트 3개를 더했다. 개행 위조 헤더는 `Headers`가 먼저 거부해 JSON을 깨는 값으로 바꿔 시험했다. 검증: bff tsc, 테스트 20개,
  `lint:deps`, `biome check` 통과. bff 전체 테스트의 실패 56개는 main에서도 똑같이 실패한다(로컬에 DB 없음).
