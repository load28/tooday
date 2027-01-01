# T407 — 비밀번호 칸은 넘는 입력을 자르지 않고 상한 문구를 보인다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2027-01-01
- 완료: 2027-01-01

## 배경

웹의 비밀번호 칸 다섯 가운데 설정의 세 칸만 `maxLength`가 있었다(main b7fba93).

| 칸 | 파일 | maxLength | 넘는 입력 |
| --- | --- | --- | --- |
| 가입 | `features/auth/signup-screen.tsx` | 없음 | "비밀번호는 128자 이하" 문구, 보내지 않음 |
| 로그인 | `features/auth/login-screen.tsx` | 없음 | "1024자 이하" 문구, 보내지 않음 |
| 비밀번호 변경 - 현재 | `features/auth/change-password-sheet.tsx` | 1024 | 브라우저가 막거나 자름 |
| 비밀번호 변경 - 새 | 같은 파일 | 128 | 같음 |
| 계정 삭제 | `features/auth/delete-account-sheet.tsx` | 1024 | 같음 |

- 한 규칙(스키마의 상한)을 가입·로그인은 문구로, 설정의 두 시트는 자르기로 지켰다.
- 새 비밀번호 칸이 가장 위험하다. 비밀번호 관리자가 만든 129자 이상의 값을 사람이 붙여 넣거나 타이핑하고 브라우저가 그 입력을 자르면, 앞 128자가
  새 비밀번호로 저장된다(Chrome 159의 글자 넣기는 잘랐다, 아래 측정). 관리자는 원래 값을 기억하므로 다음 로그인(자르지 않는 칸)에서 "비밀번호가 틀림"이 된다. 비밀번호는 가려져 있어 사용자는 잘린 것을 볼 수 없다.
- [NIST SP 800-63B-4 §3.1.1.2](https://pages.nist.gov/800-63-4/sp800-63b/authenticators)(Password Verifiers):
  "SHALL verify the entire submitted password (e.g., not truncate it)", "SHALL allow the use of password managers and autofill functionality",
  "SHOULD permit claimants to use the "paste" function when entering a password".
- 브라우저가 상한을 넘는 입력을 어떻게 다루는지는 HTML 표준상 브라우저에 맡겨져 있다. 그래서 Chrome은 아래에서 쟀고, 다른 브라우저는 재지 않았다.

## 작업 내용

목적 하나: **비밀번호 칸은 상한을 걸지 않고, 그렇게 만드는 길을 하나로 모아 타입으로 고정한다.**

- `shared/ui/input.tsx`: `Input`의 `type`을 `InputType`(`'text' | 'email' | 'number' | 'time'`, 지금 쓰는 값)으로 좁혔다. password는 없다.
  React의 `type`은 `HTMLInputTypeAttribute`이고 `(string & {})`가 들어 있어 `Exclude`로는 password가 빠지지 않으므로, 유니온을 직접 적었다.
  password는 새 `PasswordInput`만 그린다. 그 props에는 `maxLength`가 없고 `autoComplete`는 `'current-password' | 'new-password'`만 받는다.
  둘은 파일 안의 `InputElement`(옛 `Input`의 본문)를 함께 쓴다.
- `shared/ui/text-field.tsx`: `TextField`의 props를 `Input`의 props에서 파생해 같이 좁혀진다. `PasswordField`(Field + `PasswordInput`)를 더했다.
- `shared/form-text-field.tsx`: `FormPasswordField`를 더했다. 폼의 값 연결(`bind`)은 파일 안에서 `FormTextField`와 함께 쓴다.
  `FormTextField`의 props는 `TextField`에서 파생해 password를 받지 않는다.
- 다섯 칸을 `FormPasswordField`로 바꿨다. 설정의 두 시트에서 `maxLength`가 빠졌다. 상한 문구는 이미 있던 스키마 문구(`tooLong`, `newTooLong`)다.
- 타입이 닿지 않는 두 길을 도구로 막았다(리뷰 R1).
  - 웹의 raw `<input>`: `biome.json`의 `overrides`로 `apps/web/**`에 [`noRestrictedElements`](https://biomejs.dev/linter/rules/no-restricted-elements)를
    error로 켰다(Biome 2.0부터 있는 규칙). 웹에는 지금 raw `<input>`이 없다. design-guide는 정적 시안이라 raw `<input>`을 쓰므로 범위 밖에 둔다.
  - Ark의 `Field`: 의존 규칙 `web-ark-field-only-in-shared-ui`로 `@ark-ui/react/field`를 `shared/ui/field.tsx`·`input.tsx`만 가져오게 했다.
    `@ark-ui/react` 전체 묶음(`dist/index`)도 `Field`를 내보내므로 함께 막는다. `toggle-group` 같은 다른 부품은 그대로 어디서나 쓴다.
    `scripts/lint-deps.test.ts`의 표에 막을 것(웹 여섯 폴더에서 두 import)과 막지 않을 것(다른 부품, 두 파일)을 적었다.
- `docs/conventions/ui-composition.md`에 비밀번호 칸 규칙 한 단락과, raw `<input>`·Ark `Field`를 도구가 막는다는 문장.

바뀌는 화면 동작: 설정의 두 시트에서 상한을 넘는 입력이 잘리지 않고, 보내기를 누르면 상한 문구가 보이고 보내지 않는다. 가입·로그인과 같은 동작이다.
그대로인 것: 스키마·서버의 상한(128/1024), 문구, 칸의 name·autocomplete 값, 가입·로그인 화면의 동작, 다른 글자 칸의 `maxLength`.

### 기각한 대안

| 방법 | 까닭 |
| --- | --- |
| 시트의 `maxLength`만 지우기 | 다음 사람이 다시 붙여도 막을 것이 없다 |
| `FormPasswordField`만 만들고 `FormTextField`의 type만 좁히기 | `TextField`·`Input`에 바로 password를 주는 길이 남는다 |
| 소스에서 `type="password"` 문자열을 찾는 테스트 | `type={kind}`, 템플릿 문자열, props 전달이 빠져나간다(아키텍처 지적) |
| `FormTextField`를 `'text' \| 'email'`로 더 좁히기 | 규칙이 두 곳이 된다. password를 막는 목적은 `Input`의 유니온이 이미 맡는다 |

## 확인한 것

작업 환경에 의존성이 없어 CI의 임시 커밋(워크플로 `tmp407`)으로 재고 되돌렸다. 값은 모두 끝난 실행의 것이다.

- [실행 53089252573](https://github.com/load28/tooday/actions/runs/53089252573): typecheck(Tasks 4 성공), lint:deps 위반 0, scripts typecheck 테스트 6 통과,
  웹 테스트 파일 79·1,102 통과. biome은 테스트 두 곳의 줄 나눔을 지적해 고쳤고, [실행 53090041162](https://github.com/load28/tooday/actions/runs/53090041162)에서 남은 한 곳(`settings-security.test.tsx`의 줄 길이)을 고쳤다.
  같은 실행에서 typecheck·lint:deps·웹 테스트 1,102는 다시 통과했다.

변이(같은 실행의 `mut` job, 변이마다 `tsc --noEmit -p apps/web`와 `vitest run src/features/auth src/shared`):

| 변이 | tsc | vitest |
| --- | --- | --- |
| 바꾸지 않음 | 통과 | 통과 |
| 변경 시트의 현재 칸만 옛 칸(`FormTextField` + password + 1024) | 잡음 | 잡음(다섯 칸 표) |
| 계정 삭제만 옛 칸 | 잡음 | 잡음(다섯 칸 표) |
| 로그인만 옛 칸(`FormTextField` + password, main처럼 상한 없음) | 잡음 | 통과 |
| `PasswordInput`이 `maxLength`를 받고 새 칸이 128을 넘김 | 잡음(`@ts-expect-error` 셋이 쓰이지 않음) | 잡음 |
| `PasswordInput`이 스스로 `maxLength={128}` | 통과 | 잡음(테스트 셋) |
| `InputType`에 password를 더함 | 잡음(`@ts-expect-error` 셋) | 통과 |
| `Input`의 type을 좁히지 않음 | 잡음(`@ts-expect-error` 셋) | 통과 |
| 자동 완성 이름을 `string`으로 넓힘 | 잡음(`@ts-expect-error` 하나) | 통과 |
| 바꾸지 않을 쪽: `TextField`가 `maxLength`를 넘기지 않음 | 통과 | 잡음(테스트 둘) |
| 비밀번호 칸이 가려지지 않음 | 통과 | 잡음(테스트 셋) |

바꾸지 않은 것 말고는 모두 둘 중 하나 이상이 잡았다. 로그인만 옛 칸으로 돌린 변이는 main에서도 그 칸에 상한이 없어, 잡는 것은 타입뿐이다.

Chrome은 [실행 53090041162](https://github.com/load28/tooday/actions/runs/53090041162)의 `chrome_main`·`chrome_fix` job에서 쟀다. Google Chrome 159.0.8154.112(headless),
빌드한 웹과 BFF, `scripts/signed-in-screens.test.ts`의 로그인한 사람 준비를 그대로 쓰고, 화면이 입력을 받기 시작한 뒤 CDP `Input.insertText`로 200자를 넣었다.
웹과 API의 호스트가 같을 때와 다를 때 두 번씩 돌았고 두 번 모두 같은 값이다. `chrome_main`은 웹 소스를 main(b7fba93)으로 되돌린 것이다.

| 잰 것 | main | T407 |
| --- | --- | --- |
| 정적 페이지 `<input type=password maxlength=128>`에 200자를 넣은 뒤 값의 길이 | 128 | 128 |
| 비밀번호 변경 시트의 새 칸 `maxLength` | 128 | -1 |
| 같은 칸에 200자를 넣은 뒤 값의 길이 | 128 | 200 |
| 변경하기를 누른 뒤 | 비밀번호가 바뀜(잘린 128자로) | "새 비밀번호는 128자 이하로 입력해 주세요." |

Chrome 159는 `maxlength`를 넘는 글자 넣기를 잘랐고, main의 시트는 잘린 128자를 새 비밀번호로 보내 바꿨다. 이 PR에서는 값이 그대로 남고 상한 문구가 보이며 비밀번호는 바뀌지 않는다.

두 도구 규칙은 [실행 53091138404](https://github.com/load28/tooday/actions/runs/53091138404)에서 쟀다. `all` job에서 biome(676 파일, 오류 0), typecheck, lint:deps(위반 0),
`scripts/lint-deps.test.ts` 267 통과, 웹 테스트 1,102 통과였다. `mut` job은 파일 하나를 바꾸고 `biome lint <파일>`과 `bun run lint:deps`를 돌렸다.

| 변이 | biome | lint:deps |
| --- | --- | --- |
| 바꾸지 않음 | 통과 | 통과 |
| 로그인 화면에 raw `<input type="password" maxLength={128} />` | 잡음(`noRestrictedElements`) | 통과 |
| design-guide 시안에 같은 raw `<input>`(범위 밖) | 통과 | 통과 |
| 로그인 화면에서 `@ark-ui/react/field`의 `Field` import | 통과 | 잡음(`web-ark-field-only-in-shared-ui`) |
| 로그인 화면에서 `@ark-ui/react`의 `Field` import | 통과 | 잡음(같은 규칙) |
| `shared/ui/field.tsx` 그대로 | 통과 | 통과 |

## 대가와 한계

- 설정의 두 시트에서 넘는 입력이 잘리던 것이 문구로 바뀐다. 가입·로그인과 같은 동작으로 맞춘 것이고, 이 PR의 유일한 화면 변화다.
- Safari·Firefox는 재지 않았다. 그 브라우저가 `maxlength`로 입력을 막거나 자른다면 main에서 같은 어긋남이 있었을 것이고, 이 PR 뒤에는 어느 브라우저든 칸에 상한이 없다.
- 클립보드 붙여 넣기 자체는 재지 않았다. Chrome의 값은 CDP `Input.insertText`(입력기와 같은 글자 넣기)로 잰 것이다.
- 비밀번호 관리자의 자동 채우기는 재지 않았다. HTML 표준에서 `maxlength`는 사용자의 편집만 막고 스크립트의 값 대입은 막지 않으므로, 자동 채우기가 잘렸는지는 관리자가 값을 넣는 방법에 달려 있다.
- `Input`에 새 종류(예: url)가 필요하면 `InputType`에 더해야 한다.

## 완료 기준

- [x] 다섯 칸 모두 `maxLength`가 없고 `type=password`, name·autocomplete는 그대로다(`features/auth/password-fields.test.tsx`)
- [x] 상한과 같은 길이(128/1024)는 보내고, 넘으면 문구를 보이고 보내지 않는다(`settings-security.test.tsx`)
- [x] `Input`·`TextField`·`FormTextField`에 password, 비밀번호 입력에 `maxLength`와 다른 자동 완성 이름을 주면 컴파일 오류다
- [x] 절반만 고친 변이와 바꾸지 않을 쪽의 변이를 테스트나 타입이 잡는다
- [x] typecheck / biome / lint:deps / 웹 테스트 통과

## 대화 기록

> **사용자**(2027-01-01): 한회차 더해봐

> **Claude(코디네이터)**: 너는 tooday(load28/tooday) 125회차 T407의 개발 세션이다. [중략] 요지: 비밀번호 변경·계정 삭제 칸이 상한을 넘는 입력을 말없이 잘라, 잘린 값으로 저장되면 비밀번호 관리자의 값과 어긋난다. 비밀번호 칸 다섯을 FormPasswordField 하나로 모으고, 이 컴포넌트의 props 타입에서 maxLength를 빼 상한을 거는 코드가 컴파일되지 않게 한다. 설정의 두 시트도 가입·로그인처럼 자르지 않고 상한 문구를 보인다. 근거 NIST SP 800-63B-4 §3.1.1.2(전체 검증, 자르지 않음 SHALL, 붙여 넣기·비밀번호 관리자 허용). [중략]

> **Claude(코디네이터, 아키텍처 답 전달)**: (2) 소스 문자열 검사는 구조적으로 부족하다는 이견입니다. type={kind}, type={'password'}·템플릿 문자열, {...props} 전달이 모두 빠져나갑니다. 대신 타입을 가장 아래 층에서 막자는 제안 [중략] 코디네이터 판단: 구조적으로 막는 원칙에 맞으니 아키텍처 제안으로 가 주세요.

## 작업 로그

- 2027-01-01: 비밀번호 칸을 `PasswordInput` 하나로 모으고 `Input`의 type을 좁혔다. 다섯 칸을 `FormPasswordField`로 바꿨다.
  검사·테스트·변이·Chrome 측정은 임시 커밋의 CI에서 했고 그 커밋은 되돌렸다.
