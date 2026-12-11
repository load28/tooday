# T094 — tRPC 에러 appCode 타입을 클라이언트까지 추론

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-11
- 완료: 2026-12-11

## 배경

`apps/bff/src/trpc/error-formatter.ts`의 `formatTrpcError`는 도메인 에러 코드를 `data.appCode`에 싣지만,
반환 타입이 `TRPCDefaultErrorShape`라 `appCode`가 타입에서 빠졌다. tRPC는 `errorFormatter`의 반환 타입으로
라우터의 에러 shape를 추론하므로, 클라이언트의 `error.data`에도 `appCode`가 보이지 않았다.

web은 `error instanceof TRPCClientError`로 좁혔는데, 타입 인자 없는 `TRPCClientError`의 `data`는 `any`다.
그래서 `apps/web/src/shared/form.ts`(`appErrorCodeOf`)와 `apps/web/src/app/idempotent-retry.ts`
(`isRetryableTransportError`)가 `error.data as { … }` 캐스트로 필드를 꺼냈다.

## 작업 내용

- bff: `FormattedErrorData`를 `type AppErrorShape = TRPCDefaultErrorShape & { data: { appCode?: DomainErrorCode } }`로
  바꾸고 `formatTrpcError`가 `AppErrorShape`를 반환한다.
- web: `instanceof TRPCClientError`를 `@trpc/client`의 `isTRPCClientError<AppRouter>(error)`로 바꾼다.
  `AppRouter`는 `@tooday/bff`에서 `import type`으로 가져온다(공개 진입점 `contract.ts`).
  - `appErrorCodeOf`: `const appCode = error.data?.appCode; return isAppErrorCode(appCode) ? appCode : undefined;`
  - `isRetryableTransportError`: `const status = error.data?.httpStatus;`
  - `hasTrpcErrorCode`도 같은 가드를 쓴다.

바뀌지 않는 것:

- 응답 본문, 프로덕션에서 `appCode`·`stack`을 숨기는 동작.
- `isTRPCClientError`는 @trpc/client 11.36.1에서 `cause instanceof TRPCClientError` 한 줄이라 런타임 판정이 같다.
- `isAppErrorCode` 런타임 검사는 남긴다. 배포 중 버전이 어긋나 모르는 코드가 올 때의 경계다.

근거:

- tRPC 문서 Error Formatting: `errorFormatter`가 돌려준 shape가 클라이언트까지 추론된다.
  https://trpc.io/docs/server/error-formatting
- tRPC 문서 Inferring Types: 클라이언트 에러는 `TRPCClientError<AppRouter>`로 타입을 얻는다.
  https://trpc.io/docs/client/vanilla/infer-types
- `isTRPCClientError` 타입 가드. https://trpc.io/docs/typedoc/client/index/functions/isTRPCClientError

## 완료 기준

- [x] web 비테스트 코드에 `error.data as` 캐스트가 0개
- [x] `formatTrpcError` 반환 타입만 `TRPCDefaultErrorShape`로 되돌리면 web tsc가 `form.ts`의 `appCode`에서 실패한다
- [x] bff·web `tsc --noEmit`, web 테스트 21개(form, idempotent-retry, features/auth), bff `error-formatter.test.ts`,
  `lint:deps`, `biome check` 통과

## 대화 기록

> **Claude**: 주간 사용량은 10%라서 8회차를 바로 시작했습니다. 이번 회차부터는 아키텍처와 개발 세션을 새로 띄웁니다. 지금 새 아키텍처 세션이 PR 2개를 설계하고 있습니다.
>
> **Claude**: 8회차 설계가 나왔습니다. 새 개발 세션 두 개에 하나씩 넘겼고, 지금 각자 설계를 검토하고 있습니다.
>
> - **T094:** 서버가 tRPC 에러에 싣는 appCode 타입이 웹까지 추론되게 합니다. 그러면 웹에서 에러 데이터를 캐스트하던 코드를 지울 수 있습니다.
> - **T095:** insights의 stalled 필터가 표본이 충분한지 판단할 때, 다른 필터와 같은 가드(`hasEnoughSample`)를 쓰게 합니다.
>
> **Claude**: 두 PR은 건드리는 파일이 겹치지 않아서 동시에 진행합니다.
>
> [중략]
>
> **Claude**: 설계에 그대로 동의하고, 바로 구현을 시작합니다.
>
> - **런타임 동작:** 설치된 @trpc/client 11.36.1의 `isTRPCClientError`는 내부가 `cause instanceof TRPCClientError` 한 줄이라 런타임 동작이 같습니다.
> - **타입 연결:** `init.ts`가 `errorFormatter: formatTrpcError`를 넘기므로, 반환 타입만 바꾸면 AppRouter의 에러 shape에 바로 반영됩니다.
> - **남은 캐스트:** web 비테스트 코드에서 `error.data as`는 form.ts와 idempotent-retry.ts 두 곳뿐입니다. 설계의 파일 범위와 맞습니다.
>
> **Claude**: T094도 개발이 설계에 그대로 동의해서 구현을 시작했습니다.

## 작업 로그

- 2026-12-11: `formatTrpcError`가 `AppErrorShape`를 반환하게 하고, web의 에러 판별을 `isTRPCClientError<AppRouter>`로 바꿔
  `error.data` 캐스트 두 곳을 지웠다. 검증: bff·web tsc, web 테스트 21개, bff `error-formatter.test.ts` 2개, `lint:deps`,
  `biome check` 통과. 반환 타입만 되돌리면 web tsc가 `form.ts`에서 실패하는 것을 확인했다.
