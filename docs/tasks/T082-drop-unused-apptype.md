# T082 — 쓰이지 않는 공개 타입 `AppType` 제거

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-11
- 완료: 2026-12-11

## 배경

`@tooday/bff` 공개 진입점 `apps/bff/src/contract.ts`는 `AppRouter`와 `AppType` 두 타입을 재수출한다.
`AppType`(`apps/bff/src/app.ts:259`, `ReturnType<typeof createApp>`)은 Hono 앱 타입인데, 저장소 어디에서도 쓰지 않는다.
web은 tRPC의 `AppRouter`만 받고, Hono RPC 클라이언트(`hono/client`)를 쓰는 곳도 없다.

이 재수출 하나 때문에 web 타입체크가 `app.ts`와 그 import까지 따라간다. T081은 공개 타입 목록을 바꾸지 않으려고
이 제거를 보류했고, 사용자가 제거로 결정했다.

## 작업 내용

`app.ts`의 `export type AppType = ...`과 그 앞 빈 줄, `contract.ts`의 `AppType` 재수출 줄을 지운다. README bff 트리의
`contract.ts` 설명을 "web이 받는 타입(AppRouter)만 재수출"로 고친다.

바뀌지 않는 것: 의존 규칙 주석(이미 AppRouter만 언급), T081 문서(기록으로 둠), `createApp`, 서버 동작, web 코드.

## 완료 기준

- [x] 저장소에서 `AppType`이 태스크 문서(T081, T082)와 인덱스 밖에 남지 않는다
- [x] web이 타입체크로 보는 bff 파일에서 `app.ts`가 빠진다
- [x] `bun run typecheck` / `bun run check` / `bun run lint:deps` 통과, `bun test` 결과가 main과 같다

## 대화 기록

> **사용자**: 그러면 이거는 타입을 지우는 걸로 결정하자. 다음에 작업할 때 반영해.
>
> **사용자**: 그냥 지금 작업하자.
>
> **Claude**: T082 설계에 그대로 동의합니다. 보완할 점은 없습니다.
>
> main(602b468)에서 설계대로 바꿔 보고 되돌렸습니다(커밋 없음).
>
> - **타입체크:** web·bff 0건. web이 보는 bff 파일 36→28, `app.ts`가 빠집니다.
> - **lint:deps:** 위반 0건. web 171/462→163/424, bff 의존 226→225입니다.
> - **사용처:** `AppType`은 contract.ts 재수출 외에 쓰는 곳이 없고, `hono/client`(hc) 같은 Hono RPC 사용처도 없습니다. 그래서 타입 수준의 삭제일 뿐 동작은 바뀌지 않습니다.
> - **README:55:** 현재 "AppRouter·AppType"이라 설계대로 바꾸면 됩니다.
>
> 합의가 확정되면 구현하고, PR 링크를 드린 뒤 멈추겠습니다.

## 작업 로그

- 2026-12-11: `AppType` 선언과 재수출 삭제, README 설명 수정. 검증: `bun run typecheck`(4개)·`bun run check`·
  `bun run lint:deps` 통과(web 대상 171 모듈/462 의존 → 163/424, bff 226 → 225 의존). web이 타입체크로 보는 bff 파일 36개 → 28개,
  `app.ts` 빠짐. `AppType`은 태스크 문서(T081, T082)와 인덱스 행에만 남음. bff `bun test`는 main과 같은 실패 목록(DB 필요 테스트).
