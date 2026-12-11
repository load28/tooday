# T080 — bff 내부 import를 tsconfig 별칭에서 package.json `imports`로 옮기기

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-11
- 완료: 2026-12-11

## 배경

bff 소스는 내부 모듈을 `@bff/*` 별칭으로 import 한다(90개 파일, 357줄). 이 별칭은
`apps/bff/tsconfig.json`의 `paths`에만 있어서, 그 tsconfig로 컴파일할 때만 해석된다.

web의 `tsc`는 `@tooday/bff`(→ `apps/bff/src/index.ts`)를 따라 bff 소스 62개 파일을 web의
설정으로 타입체크한다. 그래서 bff 내부 경로 규칙을 `apps/web/tsconfig.json`에도
`"@bff/*": ["../bff/src/*"]`로 다시 적어야 했다. bff 패키지의 해석 규칙이 패키지 밖으로 새어 나간 구조다.

T079는 이 별칭 제거를 "web 타입체크 26건 실패"로 기각했고, web 코드가 별칭을 쓰지 못하게 하는 것을
의존 규칙 `web-only-bff-entry`에 맡겼다. 이 태스크는 그 기각 사유를 구조로 해소한다.

## 작업 내용

`apps/bff/package.json`에 subpath imports `"#bff/*": "./src/*.ts"`를 선언하고, bff 소스의
`@bff/` 지정자를 `#bff/`로 바꾼다. 그다음 두 tsconfig에서 `@bff/*` 별칭을 지운다.

`imports`는 import 하는 파일이 속한 패키지의 package.json 기준으로 해석되므로, bff 소스는 누가
컴파일하든 같은 규칙으로 해석된다. web 설정에 bff 규칙을 복제할 필요가 없어지고, web 코드에서
`#bff/*`는 해석되지 않는다(패키지 전용).

- Node.js subpath imports: https://nodejs.org/api/packages.html#subpath-imports
- TypeScript `resolvePackageJsonImports`(`moduleResolution: bundler`에서 기본 켜짐):
  https://www.typescriptlang.org/tsconfig/#resolvePackageJsonImports
- Bun 모듈 해석(`imports` 지원): https://bun.com/docs/runtime/module-resolution
- dependency-cruiser가 쓰는 enhanced-resolve는 `importsFields` 기본값이 `["imports"]`라 별도 설정 없이 해석한다.

바뀌지 않는 것: 로직·동작, T079의 의존 규칙, web의 `@/*` 별칭, `scripts/lint-deps.mjs`.

Biome organizeImports는 `#bff`를 패키지 뒤의 별칭 그룹으로 정렬하므로, 46개 파일의 import 순서가
`biome check --write`로 함께 바뀐다.

- 기각: 모듈별로 여러 PR에 나누기 — 목적이 하나(bff 내부 해석을 bff 패키지 안에 둔다)이고 모든 줄이 같은
  기계적 치환이다. 나누면 두 해석 방식이 섞인 상태가 main에 남고 별칭은 마지막 PR까지 지울 수 없다.
  대신 한 PR 안에서 커밋을 ① 전환(imports 선언·치환·정렬) ② 별칭 제거로 나눠 읽기 쉽게 한다.

## 완료 기준

- [x] `apps/bff/src`에 `@bff/` 지정자가 남지 않는다
- [x] `apps/bff/tsconfig.json`, `apps/web/tsconfig.json`에 `@bff/*` 별칭이 없다
- [x] bff·web `tsc --noEmit` 0건, `bun run typecheck` / `bun run check` 통과
- [x] `bun run lint:deps` 통과, 대상별 모듈·의존 수가 main과 같다
- [x] `bun test` 결과가 main과 같다
- [x] 역치환(`#bff/` → `@bff/`) 후 `biome check --write` 하면 `apps/bff/src`가 main과 같다

## 대화 기록

> **사용자**: 4시간 간격으로 리팩토링을 두개씩 하자. 각 피알의 범위가 너무 커서는 안되며 큰 리팩토링을 할때에는 작업을 나누어서 각 피알이 작게 되도록 하자 피알은 그 리팩토링 목적이 각각 하나만 존재해야함
>
> **사용자**: 머지까지 해야됨 다만 피알마다 다른 에이전트가 리뷰를 해야함 리뷰와 개발 원칙은 문제는 언제나 구조적으로 해결해야함 임시적으로 해결이 아닌 구조적 근본적해결을 해야하고 예외 케이스를 추가하는 형태가 아님 그리고 함수형이되 사람이 읽기에 너무 과하지않아야하며 인지부하를 고려해야함 에이전트가 코드를 고치고 수정하고 읽지만 언제나 중간에 사람이 개입해서 직접 보았을때 파악이 가능하도록 사람을 고려해서 코드가 작성되어야함 에이전트만 코드를 읽는것이 아닌 사람이 이해하는것도 필요함. 이건 절대적이며 불변적임 이것들을 개발과 리뷰에 반영하자 그리고 리뷰가 통거ㅏ하면 자동머지까지하자
>
> **사용자**: 개발이 리뷰를 반영할때도 커멘트로 남기자 그리고 개발과 리뷰가 의견을 주고받을때 서로 합의해서 진행되어야함. 뮤조건적인 리뷰 반영이 아님
>
> **사용자**: 그리고 아키텍처 에이전트가 리뷰처럼 별도 세션에서 돌아야함 이것도 개발을 진행하기전에 설계를 아키텍처에이전트가 해야하고 개발에이잔트랑 협의하고 그렇게 설계가 나오고 나중에 리뷰에이전트가 동닥할때 개발 아키텍처 리뷰 에이전트가 의견을 주고받으면서 피알에 반영되어야한다
>
> **Claude**: 설계에 동의합니다. 두 가지만 보완하면 바로 구현할 수 있습니다.
>
> main(223e9b7)을 임시 사본에서 설계대로 바꿔 검증했고, 사본은 지웠습니다. 코드·PR은 아직 없습니다.
>
> **검증 결과**
> - **타입체크:** bff·web 모두 0건. 고유 지정자 65개가 전부 `src/<경로>.ts` 파일이라 `"./src/*.ts"` 패턴 하나로 충분합니다.
> - **lint:deps:** 통과. 대상별 모듈·의존 수가 main과 같습니다. 별칭 없이 돌려도 `#bff` 187건이 모두 실제 파일로 해석됩니다(enhanced-resolve 기본값이 `importsFields: ["imports"]`).
> - **규칙 유지:** `bff-no-cross-module`, `web-only-bff-entry` 위반을 넣으면 둘 다 잡힙니다. web에서 `#bff/app`은 tsc가 아예 못 찾습니다.
> - **bun test·런타임:** 453 pass / 55 fail(DB 필요), 실패 목록이 main과 같습니다. Bun 런타임 import도 됩니다. bff Dockerfile이 package.json을 복사하니 배포에도 반영됩니다.
>
> **보완 1. import 정렬**
> Biome organizeImports가 `#bff`를 패키지 뒤 별칭 그룹으로 정렬해서, 46개 파일의 import 순서가 바뀝니다. 그래서 diff는 단순 문자열 치환이 아닙니다. 검증 기준은 "역치환 + `biome check --write` 결과가 main과 동일"로 바꾸기를 제안합니다. 실제로 돌려 보니 동일했습니다.
>
> **보완 2. 커밋 2개로 나누기**
> PR은 하나로 두고, 같은 태스크 번호로 커밋만 둘로 나누기를 제안합니다(git-commits.md 규칙 1이 허용). ① `imports` 추가 + 치환 + 정렬 ② 두 tsconfig의 별칭 제거 + 태스크 문서. 각 커밋에서 타입체크가 통과하고, 사람이 기계적 변경과 구조 변경을 따로 읽을 수 있습니다.
>
> **나누지 않는 것에 대한 의견**
> 아키텍처 의견에 동의합니다. 이 변경의 목적은 "bff 내부 경로 해석을 bff 패키지 안에 둔다" 하나입니다. 모듈별로 나누면 두 해석 방식이 섞인 임시 상태가 main에 남고, 별칭은 마지막 PR 전까지 지울 수 없습니다. 그러면 사용자 원칙인 "임시 해결 금지"와 부딪힙니다. 줄 수는 많아도 모든 줄이 같은 규칙의 기계적 변경이라, 커밋 분리로 읽는 부담을 덜 수 있습니다.
>
> **아키텍처 질문에 대한 답**
> #88 때 package.json `imports` 방식은 검토되지 않았습니다. T079 문서의 기각 항목에는 "별칭 제거 시 web 타입체크 26건 실패"만 있습니다. 새 태스크 문서에는 T079의 그 기각 사유가 이 방식으로 해소된다고 적겠습니다.
>
> 이 두 보완으로 합의되면 구현하고, PR을 열어 링크를 드린 뒤 멈추겠습니다.

## 작업 로그

- 2026-12-11: 커밋 ① — `apps/bff/package.json`에 `imports` 선언, `apps/bff/src`의 `@bff/` → `#bff/` 치환,
  `biome check --write`로 import 정렬. 검증: bff·web `tsc --noEmit` 0건, `bun run lint:deps` 통과(모듈·의존 수 main과 동일).
- 2026-12-11: 커밋 ② — `apps/bff/tsconfig.json`, `apps/web/tsconfig.json`에서 `@bff/*` 별칭 제거. 검증: `bun run typecheck`
  (4개 패키지)·`bun run check`·`bun run lint:deps` 통과, 대상별 모듈·의존 수 main과 동일. bff `bun test`는 main과 같은
  453 pass / 31 skip / 55 fail(실패는 DB가 필요한 테스트로 목록 동일). web `bun run build` 성공. 커밋 ① 트리에서
  `grep -rl "'#bff/" apps/bff/src | xargs sed -i "s#'\#bff/#'@bff/#g" && npx biome check --write apps/bff/src` 후
  `git diff origin/main -- apps/bff/src`가 비어 있음을 확인.
