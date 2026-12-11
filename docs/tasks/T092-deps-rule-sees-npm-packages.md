# T092 — web 의존 규칙이 npm 패키지를 보게

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-11
- 완료: 2026-12-11

## 배경

`.dependency-cruiser.cjs`의 `web-ui-no-query-or-transport`는 `apps/web/src/features/`가
`@tanstack/(react-query|…)`와 `@trpc/`를 import하지 못하게 막는 규칙이다. 그런데 `options.exclude`에
`'node_modules'`와 `'(^|/)dist/'`가 있어, 풀린 패키지 경로가 그래프에서 통째로 빠졌다. 그래서 이 규칙은
한 번도 발동하지 않았다. dependency-cruiser 옵션 문서에 따르면 `exclude`는 모듈을 아예 지우고,
`doNotFollow`는 모듈을 남긴 채 그 안으로 따라가지만 않는다. node_modules는 이미 `doNotFollow`에 있다.

## 작업 내용

- `exclude`에서 `'node_modules'`를 지우고, dist 패턴을 `'^(apps|packages)/[^/]+/dist/'`로 좁힌다.
  `@trpc/client`는 `node_modules/.bun/…/@trpc/client/dist/index.d.mts`로 풀리므로 두 줄을 모두 바꿔야 한다.
- 드러난 위반 1건을 고친다: `apps/web/src/features/auth/account-errors.ts → @trpc/client`.
  - `apps/web/src/shared/form.ts`의 `TRPC_ERROR_CODES`에 `forbidden`·`unprocessableContent`를 더한다.
  - `account-errors.ts`의 `@trpc/client` import와 `error.data as { code?: unknown }` 캐스트를 지우고,
    네 분기를 기존 `hasTrpcErrorCode(error, TRPC_ERROR_CODES.x)`로 1:1 바꾼다.
- 분기 순서, 문구, appCode 우선, tRPC 코드 폴백은 그대로다.

## 완료 기준

- [x] exclude만 바꾼 상태에서 `account-errors.ts → @trpc/client`가 error로 나온다
- [x] node_modules만 빼고 dist 패턴을 그대로 두면 위반이 0건이어서, 두 줄 모두 필요함을 확인한다
- [x] `bun run lint:deps` 4개 대상, `bun run typecheck`, `bun run check` 통과
- [x] `features/auth` vitest 14개 통과

## 대화 기록

> **Claude**: 두 PR 모두 리뷰 수정 요청은 없었고, CI도 모두 초록이었습니다. 주간 사용량이 8%라서 다음 회차 설계를 바로 시작했습니다.
>
> **Claude**: 다음 회차 설계가 나와서 개발 세션과 협의를 시작했습니다.
>
> - **T091:** 인증 Redis 어댑터가 저장된 토큰을 `as StoredToken`으로 검증 없이 쓰고 있습니다. 이걸 T090처럼 valibot 스키마로 검증하게 바꿉니다. 정상 레코드의 동작은 그대로입니다. 형식이 깨진 레코드만 지금처럼 그냥 진행되지 않고 오류를 던지게 됩니다. 인증 쪽이라 이 차이를 PR에 따로 밝히게 했습니다.
> - **T092:** 웹 기능 코드가 `@trpc`를 직접 import하지 못하게 막는 의존 규칙이 있는데, 설정 때문에 지금까지 한 번도 동작하지 않았습니다. 설정을 고치면 숨어 있던 위반 1건이 드러나서 그것도 함께 고칩니다.
>
> **Claude**: 아키텍처 설계에 그대로 동의합니다. 보탤 것은 없고, 실험으로 확인한 사실만 적습니다.
>
> **확인한 것 (main b883f5d)**
> - **규칙이 죽어 있는 이유:** exclude 두 줄을 모두 바꿔야 위반이 드러납니다. `node_modules`만 빼고 dist 패턴을 그대로 두면 위반은 여전히 0건입니다. `@trpc/client`가 `node_modules/.bun/@trpc+client…/dist/index.d.mts`로 풀리는데, 옛 `(^|/)dist/`가 이 경로를 지우기 때문입니다.
> - **규칙이 살아나는지:** exclude만 바꾸면 web에서 `account-errors.ts → @trpc/client` 위반 1건이 error로 나옵니다. 다른 위반은 없습니다.
> - **코드까지 바꾼 뒤:** lint:deps 4개 대상, web tsc, biome가 통과했고, `features/auth` vitest 14개도 모두 통과했습니다.
> - **동작:** `hasTrpcErrorCode`는 기존 분기와 같은 `instanceof TRPCClientError`와 `data?.code` 비교라 결과가 같습니다. tRPC 코드로 폴백하는 경로는 `settings-security.test.tsx`가 FORBIDDEN·UNPROCESSABLE_CONTENT 같은 코드로 이미 검사합니다.
>
> 합의가 확인되면 구현하겠습니다.
>
> **Claude**: T092는 설계 합의가 끝나 구현을 시작했습니다.

## 작업 로그

- 2026-12-11: exclude에서 node_modules를 빼고 dist 패턴을 워크스페이스 빌드 출력으로 좁혔다. 드러난
  `account-errors.ts → @trpc/client` 위반을 `hasTrpcErrorCode`로 바꿔 고쳤다. lint:deps·typecheck·check와
  `features/auth` 테스트 14개가 통과했다.
