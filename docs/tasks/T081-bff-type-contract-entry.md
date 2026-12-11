# T081 — `@tooday/bff` 공개 진입점을 서버 부트 파일에서 타입 전용 파일로 분리

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-11
- 완료: 2026-12-11

## 배경

`apps/bff/package.json`의 `exports["."]`가 `src/index.ts`를 가리킨다. 이 파일은 DB 연결, `Bun.serve`,
종료 신호 처리로 서버를 띄우는 부트 파일이면서, 파일 중간(`index.ts:149-150`)에서 web이 받는 타입
`AppType`·`AppRouter`도 내보낸다. 공개 진입점과 런타임 진입점이 한 파일에 섞여 있다.

- web의 `tsc`가 `@tooday/bff`를 따라 부트 파일과 그 import(어댑터, 마이그레이션, Redis 등)까지 bff 소스 62개 파일을
  web 설정으로 타입체크한다.
- web 번들이 서버 부트 코드를 끌어오지 않는 것은 사람이 `import type`을 지키는 데 달려 있다. `verbatimModuleSyntax`에서는
  `import { type AppRouter } from '@tooday/bff'`(안쪽 `type`)가 `import {} from '@tooday/bff'`로 남아 모듈을 실행한다
  (TypeScript 5.0 릴리스 노트의 `--verbatimModuleSyntax` 예시). 진입점이 부트 파일이면 이 한 줄로 서버 부트 코드가 web에 들어간다.

## 작업 내용

`apps/bff/src/contract.ts`를 만들어 타입 재수출 두 줄만 두고, `exports["."]`를 이 파일로 바꾼다. `index.ts`의 타입 재수출
두 줄은 지운다. 의존 규칙 `web-only-bff-entry`의 허용 경로도 `index.ts` → `contract.ts`로 옮기고, README의 bff 트리에 한 줄을 더한다.

- package.json `exports`가 패키지의 공개 인터페이스를 정한다: https://nodejs.org/api/packages.html#package-entry-points
- `export type`은 출력에서 지워진다(TypeScript 3.8 type-only imports and exports):
  https://www.typescriptlang.org/docs/handbook/release-notes/typescript-3-8.html#type-only-imports-and-export

이름 `contract.ts`는 의존 규칙 주석("계약은 packages/shared와 @tooday/bff 진입점")과 README의 "web ↔ bff 계약"과 같은 단어다.

바뀌지 않는 것: 서버 실행 경로(`dev`, `start`, Dockerfile 모두 `src/index.ts`), 런타임 동작, web 코드
(`import type { AppRouter } from '@tooday/bff'`), 공개 타입 목록.

- 보류: `AppType` 제거 — 지금 쓰는 곳은 없지만 공개 타입 목록을 바꾸는 별도 결정이라 이 태스크에 넣지 않는다.

## 완료 기준

- [x] `@tooday/bff`가 `apps/bff/src/contract.ts`로 해석되고, 이 파일은 타입 재수출만 담는다
- [x] `bun build apps/bff/src/contract.ts` 결과가 빈 모듈이다
- [x] web이 타입체크로 보는 bff 파일에 부트 파일·어댑터·마이그레이션이 없다
- [x] web이 bff 내부(`#bff/*`, 상대 경로, `index.ts`)를 import 하면 실패하고 `@tooday/bff`는 통과한다
- [x] `bun run typecheck` / `bun run check` / `bun run lint:deps` 통과, `bun test` 결과가 main과 같다

## 대화 기록

> **사용자**: 4시간 간격으로 리팩토링을 두개씩 하자. 각 피알의 범위가 너무 커서는 안되며 큰 리팩토링을 할때에는 작업을 나누어서 각 피알이 작게 되도록 하자 피알은 그 리팩토링 목적이 각각 하나만 존재해야함
>
> **사용자**: 머지까지 해야됨 다만 피알마다 다른 에이전트가 리뷰를 해야함 리뷰와 개발 원칙은 문제는 언제나 구조적으로 해결해야함 임시적으로 해결이 아닌 구조적 근본적해결을 해야하고 예외 케이스를 추가하는 형태가 아님 그리고 함수형이되 사람이 읽기에 너무 과하지않아야하며 인지부하를 고려해야함 에이전트가 코드를 고치고 수정하고 읽지만 언제나 중간에 사람이 개입해서 직접 보았을때 파악이 가능하도록 사람을 고려해서 코드가 작성되어야함 에이전트만 코드를 읽는것이 아닌 사람이 이해하는것도 필요함. 이건 절대적이며 불변적임 이것들을 개발과 리뷰에 반영하자 그리고 리뷰가 통거ㅏ하면 자동머지까지하자
>
> **사용자**: 개발이 리뷰를 반영할때도 커멘트로 남기자 그리고 개발과 리뷰가 의견을 주고받을때 서로 합의해서 진행되어야함. 뮤조건적인 리뷰 반영이 아님
>
> **사용자**: 그리고 아키텍처 에이전트가 리뷰처럼 별도 세션에서 돌아야함 이것도 개발을 진행하기전에 설계를 아키텍처에이전트가 해야하고 개발에이잔트랑 협의하고 그렇게 설계가 나오고 나중에 리뷰에이전트가 동닥할때 개발 아키텍처 리뷰 에이전트가 의견을 주고받으면서 피알에 반영되어야한다
>
> **Claude**: PR 2 설계에 동의합니다. 검증 항목 하나만 바꾸자고 제안합니다.
>
> 최신 main(2ae28b5)에서 설계대로 바꿔 보고 되돌렸습니다. 코드·커밋은 없습니다.
>
> **재현 결과 (아키텍처 수치와 일치)**
> - **타입체크:** web·bff 모두 0건. web이 보는 bff 파일이 62개에서 36개로 줄고, adapters·index.ts·마이그레이션은 빠집니다.
> - **lint:deps:** 위반 0건. web 대상이 197 모듈/541 의존에서 171/462로 줄고, bff는 contract.ts가 더해져 76→77 모듈입니다.
> - **의존 규칙:** web에서 상대 경로로 `bff/src/app`이나 `bff/src/index`를 import 하면 둘 다 `web-only-bff-entry`로 잡힙니다.
>
> **보완: 검증 항목 교체**
> "web에서 AppRouter를 값으로 쓰면 타입 오류"는 main에서도 이미 오류(TS1484)라서, 이 변경을 검증하지 못합니다.
>
> 실제 위험은 다른 데 있습니다. `verbatimModuleSyntax`가 켜져 있으면 `import { type AppRouter } from '@tooday/bff'`처럼 type을 안쪽에 쓴 import가 `import {} from '@tooday/bff'`로 남습니다(tsc로 직접 확인). 지금 main이라면 이것만으로 서버 부트 모듈이 web 번들에 들어갈 수 있습니다. 이 PR 뒤에는 contract.ts로 해석돼 런타임에 아무것도 없습니다.
>
> 그래서 그 항목을 "`bun build apps/bff/src/contract.ts` 결과가 빈 모듈"로 바꾸자고 제안합니다. 확인해 보니 `// @bun` 한 줄만 나옵니다. PR 설명의 문제 서술에도 이 근거를 적겠습니다.
>
> **합의할 점**
> 1. **파일 이름 `contract.ts`:** 동의합니다. 의존 규칙 주석("계약은 packages/shared와 @tooday/bff 진입점")과 README의 "web ↔ bff 계약"이 같은 단어를 쓰고 있어 새 용어가 생기지 않습니다.
> 2. **`AppType` 유지:** 동의합니다. 이 PR은 공개 타입 목록을 바꾸지 않아야 목적이 하나로 유지됩니다. 다만 web이 보는 36개 파일 중 상당수는 AppType이 끌고 오는 `app.ts` 쪽이라, 제거 여부는 다음 후보로 남길 만합니다.
>
> **나누지 않음:** 동의합니다. 목적 하나, 약 10줄입니다.
>
> 이 보완으로 합의되면 구현하고, PR을 열어 링크를 드린 뒤 멈추겠습니다.

## 작업 로그

- 2026-12-11: `contract.ts` 추가, `exports["."]` 교체, `index.ts` 타입 재수출 삭제, 의존 규칙 허용 경로와 README 갱신. 검증:
  `bun run typecheck`(4개)·`bun run check`·`bun run lint:deps` 통과(web 대상 197 모듈/541 의존 → 171/462, bff 76 → 77 모듈).
  web이 타입체크로 보는 bff 파일 62개 → 36개, 부트 파일·어댑터·마이그레이션·Redis 없음. `bun build apps/bff/src/contract.ts` 출력은
  `// @bun` 한 줄. web에 상대 경로 `bff/src/app`·`bff/src/index` import를 임시로 넣으면 `web-only-bff-entry`로 실패, `#bff/app`은
  tsc가 해석하지 못함(되돌림). bff `bun test`는 main과 같은 453 pass / 31 skip / 55 fail(DB 필요 테스트, 목록 동일). web `bun run build` 성공.
