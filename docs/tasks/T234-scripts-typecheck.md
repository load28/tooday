# T234 — `bun run typecheck`가 scripts 아래의 TypeScript도 BFF와 같은 규칙으로 검사한다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-22
- 완료: 2026-12-22

## 배경

배포 설정을 지키는 CI 검사는 `scripts/` 아래 TypeScript로 쓰여 있다. main 9b80d44의 `bun run typecheck`는 `turbo run typecheck`이고, turbo는 `package.json`의 워크스페이스(`apps/*`, `packages/*`)만 본다.
`scripts/`에는 `tsconfig.json`도 없었다. Bun은 타입을 확인하지 않고 실행하므로("Bun runs TypeScript files without checking their types.", oven-sh/bun `bun-v1.4.5` `docs/typescript.mdx` 59행) 검사 스크립트의 타입 오류는 어디에서도 드러나지 않았다.
78회차 아키텍처 설계가 이 태스크를 정했다. 같은 회차의 T235(차트 appVersion과 이미지 태그 맞춤)와 동시에 진행하고 T234가 먼저 머지된다.

## 작업 내용

목적 하나: `bun run typecheck`가 `scripts/` 아래의 모든 TypeScript를 BFF와 같은 컴파일러 옵션으로 검사하고, 그 범위나 옵션이 줄면 CI가 실패한다.

1. `scripts/tsconfig.json`(새): `tsconfig.base.json`을 상속하고 `types: ["bun"]`만 적는다. `include`를 적지 않아 새 하위 폴더도 검사 대상이다.
2. `package.json`: `typecheck`는 `tsc --noEmit -p scripts && turbo run typecheck`다. turbo가 뒤에 있어 `bun run typecheck --filter=…`의 인자는 지금처럼 turbo로 간다.
   루트 devDependencies에 `@types/bun` `^1.4.5`를 더했다. BFF와 같은 범위이고 `bun.lock`은 루트 항목 한 줄만 늘었다. 새로 받는 패키지는 없다.
3. 드러난 타입 오류 7개를 원인에서 고쳤다. `any`, 단언, 무시 주석, 검사 제외를 쓰지 않았다. 실제 `@types/bun` 1.4.5와 TypeScript 6.0.3으로 CI에서 받은 목록이다.

   | 자리 | 원인 | 고친 방법 |
   | --- | --- | --- |
   | `check-terraform-version-floor.ts` 30행 | 길이를 확인해도 `requiredCore[0]`은 `string \| undefined` | 첫 값과 나머지로 나눠 받아, 첫 값이 없거나 나머지가 있으면 지금과 같은 오류를 낸다 |
   | `check-workload-config-references.test.ts` 113행 | `readonly string[]`을 `string[]` 자리에 넘김 | 복사본을 넘긴다 |
   | `local-cluster.test.ts` 39·40·142·186행 | `Bun.YAML.parse`의 결과(`unknown`)에서 태그를 바로 읽음 | `textAt`이 `fields()`로 한 단계씩 확인하며 읽고, 문자열이 아니면 파일과 키를 적은 오류를 낸다 |
   | `local-cluster.test.ts` 216행 | `unknown`인 워크플로에서 단계를 바로 읽음 | 같은 단계가 있는지를 `toMatchObject`로 확인한다 |

4. `scripts/typecheck.test.ts`(새): 적힌 설정이 아니라 tsc가 낸 결과로 확인한다. scripts 아래 모든 `.ts`·`.tsx`·`.mts`·`.cts`가 `tsc --listFilesOnly`에 있고, `tsc --showConfig`의 컴파일러 옵션이 BFF와 같고,
   파일 전체를 건너뛰게 하는 `// @ts-nocheck`가 없다. tsc와 turbo를 대역으로 바꾼 임시 폴더에서 `bun run typecheck`를 실제로 돌려, 둘 다 불리고 어느 하나가 실패해도 실패하는 것을 본다.
   checks job에 이 테스트와 `bun run typecheck`가 의존성 설치 뒤에 있는 것도 본다.
5. `.github/workflows/test.yml` checks job의 "Typecheck" 앞에 이 테스트 단계를 두었다.
6. `README.md`와 `docs/conventions/type-safety.md`에 scripts도 대상임을 적었다.

아키텍처 시안에서 고친 것:

- 시안은 `local-cluster.test.ts`의 YAML 값과 새 테스트의 워크플로를 `as { … }`로 읽었다. 단언은 오류를 덮을 뿐이라 이미 있는 `fields()`로 확인하며 읽는다. 기대값은 그대로다.

고르지 않은 대안:

- scripts를 워크스페이스로 만들기: Dockerfile 두 개가 워크스페이스의 `package.json`을 하나씩 복사하므로 운영 이미지 빌드까지 함께 바뀐다. scripts는 배포하지 않는다.
- turbo 루트 작업(`//#typecheck:scripts`): 등록과 스크립트가 두 파일로 나뉘고, scripts가 `apps/bff` 소스를 가져오므로 캐시 입력도 따로 맞춰야 한다. 몇 초 걸리는 검사라 얻는 것이 적다.
- `bun check`: TypeScript 6.0.3을 쓰는 워크스페이스와 다른 검사기가 판정하게 된다. 옮긴다면 저장소 전체를 한 번에 옮겨야 한다.
- `bun test --check`: 테스트 단계가 여럿으로 나뉘어 있어 하나라도 빠지면 그 파일은 검사되지 않는다.

이번 검사가 보지 않는 것:

- `scripts/lint-deps.mjs`(JavaScript).
- `as`와 줄 단위 `@ts-expect-error`·`@ts-ignore`. 워크플로를 `as`로 읽는 기존 테스트는 타입 오류가 아니어서 고치지 않았다.
- `.d.ts` 안(`skipLibCheck`). 이것은 워크스페이스도 같다.
- `tsconfig.base.json`이나 BFF 설정 자체가 느슨해지는 것. 테스트는 scripts가 BFF와 같은지만 본다.
- 커밋할 때의 lefthook. 타입 검사는 CI와 직접 실행에서만 돈다.

## 완료 기준

- [x] 실제 `@types/bun`으로 나온 오류를 모두 고치고 `bun run typecheck`가 통과한다
- [x] 새 하위 폴더의 틀린 파일을 `bun run typecheck`가 그 파일 이름으로 실패시킨다
- [x] 고친 스크립트와 테스트의 기대값이 그대로이고 통과한다
- [x] 변이가 모두 테스트를 실패시킨다(작업 로그)

CI의 모든 job이 초록인지는 PR 체크에서 확인한다. 머지 조건이다.

### 리뷰 반영

- R1(리뷰, 아키텍처 대조 S1과 같음): "Typecheck" 단계에 `working-directory: apps/bff`를 더하면 BFF만 검사하는데도 테스트가 통과했다. 그 폴더에도 `typecheck` 스크립트가 있기 때문이다. CI 연결 테스트가 명령뿐 아니라 단계 전체를 비교하게 했다.
- S1(리뷰): `// @TS-NOCHECK`와 `/* a */ // @ts-nocheck`도 파일 전체의 검사를 끄는데 테스트가 놓쳤다. 정규식을 `/\/\/\/?\s*@ts-nocheck/i`로 바꿨다. TypeScript는 파일 맨 앞 주석들에서 `//`나 `///` 바로 뒤의 지시어를 읽고 이름을 소문자로 바꿔 비교한다
  (microsoft/TypeScript `v6.0.3` `src/compiler/parser.ts`의 `processCommentPragmas`·`singleLinePragmaRegEx`·`addPragmaForMatch`). 주석이 줄 처음에 있는지는 보지 않는다. `/* @ts-nocheck */`는 검사를 끄지 않아 막지 않는다.
  tsc가 무시하는 꼴도 일부 함께 막는다: 코드 뒤에 온 것, `////`로 시작하는 것, `@ts-nocheckx`처럼 뒤에 글자가 붙은 것, 뒤의 `// @ts-check`가 되돌린 것, 문자열 안의 같은 글자.

## 대화 기록

> **사용자**: 주간한도 85프로까지 회차를 계속해라
>
> **Claude(개발)**: 설계에 동의하고 바로 구현합니다. 한 가지는 다르게 합니다.
>
> - **동의한 것:** `scripts/tsconfig.json`이 기본 설정을 상속하고, `bun run typecheck`가 tsc와 turbo를 차례로 돌립니다. main 9b80d44와 bun-types 1.4.5 원문에서 근거를 확인했습니다. `@types/bun` 1.4.5도 이미 bun.lock에 있습니다.
> - **다르게 할 것:** 시안은 `local-cluster.test.ts`의 YAML 값과 새 테스트의 워크플로를 `as { … }`로 읽습니다. 단언으로 오류를 덮지 말라는 규칙에 맞지 않아, 이미 있는 `fields()`로 값을 확인하며 읽겠습니다. 기대값은 그대로입니다.
>
> 첫 CI 임시 커밋에서 진짜 `@types/bun`의 오류 목록부터 받습니다.

> **Claude(코디네이터, 리뷰 전달)**: #250 리뷰 결과를 전합니다. 필수 1건, 권장 1건이며 근거는 리뷰의 PR 코멘트에 있습니다.
>
> R1(필수): 아키텍처 S1과 같은 빈칸입니다. "Typecheck" 단계에 working-directory: apps/bff를 더하면 scripts 검사가 빠지는데도 통과합니다. 태스크 목적이 깨지므로 필수로 본다고 합니다. 이미 준비한 5c5f357이 단계 전체를 비교하니 R1도 막는지 확인해 주세요.
>
> 리뷰 S1(권장): // @TS-NOCHECK와 /* a */ // @ts-nocheck는 파일 전체의 타입 검사를 끄는데 테스트가 놓칩니다. 제안한 정규식은 /\/\/\/?\s*@ts-nocheck/i 입니다. 제안을 그대로 옮기지 말고 TypeScript 원문에서 이 지시어를 읽는 규칙과 맞는지 확인해 주세요. 실제로 검사를 끄는 꼴은 잡고, 끄지 않는 꼴까지 막게 된다면 그 범위를 문서에 사실대로 적으면 됩니다. [중략]

## 작업 로그

- 2026-12-22: CI 임시 실행(50946768920)에서 설정만 넣은 상태로 `bun run typecheck`를 돌려 위 표의 오류 7개를 받았다. 손으로 고친 `bun.lock`은 `bun install --frozen-lockfile`을 통과했다.
- 2026-12-22: CI 임시 실행(50947184706)에서 고친 뒤의 타입 검사, `--filter=@tooday/shared` 전달, Biome, 고친 파일의 테스트 261개가 통과했다. 새 하위 폴더에 둔 틀린 파일은 `scripts/ci/tmp-t234/wrong.ts(1,14): error TS2322`로 실패했다.
  BFF 이미지가 쓰는 운영 설치 명령(`--production --filter '@tooday/bff'`)도 통과했고 루트의 `@types/bun`은 설치되지 않았다. 임시 워크플로와 틀린 파일은 지웠다.
- 2026-12-22: 변이 36개가 모두 테스트를 실패시켰다. 검사 범위 아홉, 컴파일러 옵션 여섯, 명령 아홉, 워크플로 일곱, 고친 테스트와 스크립트 다섯이다. 이 환경에는 의존성이 없어 전역 tsc 6.0.2와 Bun 타입 대역으로 쟀다.
- 2026-12-22: `check-terraform-version-floor.ts`를 `required_core` 입력 여덟 가지로 main과 비교해 출력과 종료 코드가 같은 것을 확인했다.
- 2026-12-22: 리뷰 R1·S1 반영. 타입 검사 단계를 `apps/bff`에서 돌리는 것과 그 단계에 `env`를 더하는 것, `@ts-nocheck` 표기 세 가지(대문자, 블록 주석 뒤, 콜론)를 변이에 더해 41개가 모두 테스트를 실패시켰다.
  `@ts-nocheck` 표기 17가지를 tsc 6.0.2의 결과와 비교했다. 검사를 끄는 10가지를 모두 막고, 끄지 않는 7가지 가운데 4가지를 함께 막는다.
