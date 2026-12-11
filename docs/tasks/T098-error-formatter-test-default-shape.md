# T098 — tRPC 에러 포맷터 테스트가 실제 기본 shape로 검증

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-11
- 완료: 2026-12-11

## 배경

`apps/bff/src/trpc/error-formatter.test.ts`의 헬퍼 `format()`은 `formatTrpcError`에 넘길 shape를 손으로 만들었다.
shape의 `code`는 `0`, `data.httpStatus`는 호출마다 손으로 적은 숫자였고, 이 가짜 값이 타입에 맞지 않아
`as unknown as TRPCDefaultErrorShape`로 덮었다. 헬퍼의 반환 타입도 `TRPCDefaultErrorShape`로 적혀 있어
`formatTrpcError`가 돌려주는 `AppErrorShape`의 `appCode`가 보이지 않았고, 그래서 테스트 안에
`(x.data as { appCode?: string })` 캐스트가 두 번 더 있었다. 캐스트가 모두 3곳이다.

## 작업 내용

- `format()`이 shape를 tRPC 기본 shape와 같은 방식으로 만든다. `code`는 `TRPC_ERROR_CODES_BY_KEY[error.code]`
  (`@trpc/server/rpc`), `data.httpStatus`는 `getHTTPStatusCodeFromError(error)`(`@trpc/server/http`)로 만든다.
- shape를 `const shape: TRPCDefaultErrorShape`로 선언하고 `as unknown as`를 지운다.
- `httpStatus` 인자와 8개 호출부의 `httpStatus:` 줄을 지운다.
- 헬퍼의 반환 타입 표기를 지운다. 반환이 `AppErrorShape`로 추론돼 `(x.data as { appCode?: string })` 두 곳이
  `x.data.appCode`가 된다.

바뀌지 않는 것:

- 운영 코드는 그대로다. 테스트 파일만 바뀐다.
- 테스트 이름, 케이스, 단언이 같다. 손으로 적었던 상태 코드(422, 503, 412, 401, 500)는 tRPC 매핑 값과 같다.

근거:

- tRPC 11.36.1의 `getDefaultErrorShape`(`unstable-core-do-not-import/error/formatter.ts`)는 기본 shape의 `code`를
  `TRPC_ERROR_CODES_BY_KEY[error.code]`로, `data.httpStatus`를 `getHTTPStatusCodeFromError(error)`로 만든다.
  `getDefaultErrorShape`는 공개 export가 아니고, 두 함수는 `@trpc/server/rpc`와 `@trpc/server/http`로 공개돼 있다.
- tRPC 문서 Error Formatting: https://trpc.io/docs/server/error-formatting
- 이 저장소의 [type-safety.md](../conventions/type-safety.md) "단일 선언, 파생 사용".

## 완료 기준

- [x] `error-formatter.test.ts`에 `as` 캐스트와 `code: 0`이 없다
- [x] bff `tsc --noEmit` 0 오류, `bun test src/trpc/error-formatter.test.ts`(2개), `biome check`, `lint:deps` 통과
- [x] 헬퍼 반환 타입을 `TRPCDefaultErrorShape`로 되돌리면 tsc가 `appCode`에서 실패한다

## 대화 기록

> **Claude**: 주간 사용량이 14%라서 10회차를 바로 시작했습니다. 새 아키텍처 세션이 PR 2개를 설계하는 중입니다.
>
> **Claude**: 10회차 설계가 나왔습니다. 새 개발 세션 두 곳에 하나씩 넘겼습니다.
>
> - **T098:** bff의 tRPC 에러 포맷터 테스트에 남은 캐스트 3곳을 없앱니다. 테스트 입력을 손으로 쓴 가짜 값 대신, tRPC가 실제로 만드는 기본 shape와 같게 만듭니다.
> - **T099:** 가입 시 이메일 중복을 판별하는 코드에서 에러 모양을 짐작해 단언하던 부분을 바꿉니다. pg 드라이버가 선언한 `DatabaseError` 클래스로 확인하게 합니다.
>
> [중략]
>
> **Claude**: 설계에 동의합니다. 바로 구현을 시작합니다.
>
> - **공개 API 확인:** tRPC 11.36.1에서 `TRPC_ERROR_CODES_BY_KEY`는 `@trpc/server/rpc`, `getHTTPStatusCodeFromError`는 `@trpc/server/http`로 공개돼 있습니다. `getDefaultErrorShape` 자체는 공개되지 않아서 두 함수로 조립하는 설계가 맞습니다.
> - **같은 조립:** `getDefaultErrorShape`도 shape의 `code`와 `data.httpStatus`를 이 두 함수로 만듭니다.
> - **추론:** 반환 타입을 지우면 `formatTrpcError`의 `AppErrorShape`가 추론돼 `appCode` 캐스트 두 개가 빠집니다.
>
> **Claude**: T098은 개발이 설계에 그대로 동의해서 구현을 시작했습니다.

## 작업 로그

- 2026-12-11: 테스트 헬퍼가 shape의 `code`와 `httpStatus`를 tRPC 공개 함수로 만들게 하고 캐스트 3곳과 `httpStatus` 인자를
  지웠다. 검증: bff tsc 0 오류, 테스트 2개 통과, `biome check`, `lint:deps` 통과. 반환 타입을 되돌리면 tsc가 `appCode`
  두 곳에서 TS2339로 실패하는 것을 확인했다.
