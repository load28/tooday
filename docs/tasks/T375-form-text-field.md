# T375 — 폼과 글자 칸을 잇는 코드를 부품 하나로 모은다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-30
- 완료: 2026-12-30

## 배경

글자 칸 아홉 곳(로그인 2, 가입 3, 비밀번호 변경 2, 계정 삭제 1, 새 프로젝트 1)이 같은 네 줄을 되풀이한다. 예: `apps/web/src/features/auth/login-screen.tsx:102`(main ad4fc9a).

```tsx
value={field.state.value}
onBlur={field.handleBlur}
onChange={(event) => field.handleChange(event.currentTarget.value)}
error={fieldErrorMessage(field.state.meta.errors, messages.email)}
```

- 칸마다 다른 것(이름, 자동 완성, 길이)과 늘 같은 것이 섞여, 무엇이 이 칸만의 것인지 훑어야 보인다.
- `onBlur`나 `error`를 빠뜨리거나 다른 칸의 문구를 넘겨도 타입 검사를 통과한다.

네 줄이 이 순서로 붙어 있는 곳만 정규식으로 바꿨고 아홉 곳이 모두 걸렸다. 다른 것은 문구의 이름(`messages.X`)뿐이고, 그 이름은 아홉 곳 모두 폼의 칸 이름과 같다.

## 작업 내용

목적 하나: 네 줄을 `apps/web/src/shared/form-text-field.tsx`의 `FormTextField`에 모은다.

```tsx
<FormTextField field={field} messages={messages} label={…} type="email" name="email" maxLength={…} />
```

- `field`와 폼의 문구 묶음(`useFormMessages`의 결과)을 받아 `TextField`에 잇고, 나머지 속성은 그대로 넘긴다.
- **문구:** 부품이 `messages[field.name]`으로 고른다. 문구 묶음의 키는 전부터 폼 스키마의 칸 이름에서 나온다. 부르는 곳이 문구를 고르지 않으므로 다른 칸의 문구를 넘길 자리가 없다.
- **타입:** `field`는 쓰는 것만 적은 모양으로 받는다. 색처럼 정해진 값만 받는 칸을 넘기면 컴파일 오류다. 그 칸의 키가 없는, 다른 폼의 문구 묶음도 오류다.
- 네 줄로 이을 수 없는 칸은 이 부품을 쓰지 않는다. 새 업무의 제목은 `TextField`가 아니라 `Input`이고 오류를 따로 그리므로 그대로 둔다.
- 가입의 이름 칸을 지키는 테스트를 더한다. 이메일을 틀리게 적어 제출한 뒤 이름을 지우면 이름 칸의 문구가 보인다. `revalidateLogic()`은 제출한 뒤에는 고칠 때마다 검증한다([Dynamic Validation](https://tanstack.com/form/latest/docs/framework/react/guides/dynamic-validation)).
- `docs/conventions/ui-composition.md`에 폼의 글자 칸을 잇는 방법을 적는다.

검증 규칙, 문구, 칸의 속성, `TextField`, `Field`, `fieldErrorMessage`는 그대로다.

### 기각한 대안

| 방법 | 까닭 |
| --- | --- |
| TanStack의 `createFormHook`([Form Composition](https://tanstack.com/form/latest/docs/framework/react/guides/form-composition)) | 공식 방법이지만 폼마다 `useForm`을 `useAppForm`으로 바꾸고 컨텍스트를 둘 둔다. 문서의 예는 칸의 값을 `useFieldContext<string>()`로 적으므로, 색 칸에 써도 그 부품의 타입은 모른다. 묶을 부품이 하나뿐이라 얻는 것이 적다 |
| 칸마다 `messages={messages.email}`로 넘기기(설계의 시안) | 다른 칸의 문구를 넘겨도 타입이 통과해, 칸마다 테스트가 있어야 잡는다 |
| 속성을 돌려주는 함수(`{...bind(field)}`) | 펼침을 어디에 두는지에 따라 뒤의 속성이 앞의 것을 조용히 덮는다 |

## 확인한 것

옛 코드는 main ad4fc9a다. CI의 임시 커밋으로 재고 되돌렸다([화면, 크기, 옛 코드](https://github.com/load28/tooday/actions/runs/52735915905), [변이](https://github.com/load28/tooday/actions/runs/52736453732), [웹 전체, 타입과 규칙](https://github.com/load28/tooday/actions/runs/52736874238)).

- **화면:** 운영 빌드를 CI의 Chrome으로 열어 네 화면의 다섯 폼을 스무 상태에서 읽었다. 처음 연 때, 제출 전에 칸을 떠난 때, 제출한 뒤, 지운 때, 너무 긴 때가 들어 있다. 폼의 HTML, 칸의 값, `aria-invalid`, 설명으로 이어진 문구, 초점이 있는 칸이 옛 화면과 글자까지 같다.
- **옛 코드에서의 가입 테스트:** 더한 테스트는 옛 코드에서도 통과한다. 옛 코드의 이름 칸에 `messages.email`을 넘기면 웹의 테스트 가운데 이 테스트만 실패한다.
- **변이:** 부품과 가입의 문구 묶음을 한 군데씩 고친 13가지를 새 테스트 파일과 가입 화면의 테스트, 타입 검사로 돌렸다. 12가지를 잡는다.
  - 남은 하나는 `handleChange`를 메서드 모양으로 적는 것이다. 그렇게 적어도 색 칸은 여전히 컴파일 오류여서 막는 것이 달라지지 않는다.
- **크기:** 웹의 JavaScript 전체는 1,102,675B에서 1,101,951B로 줄고, brotli로는 가장 큰 묶음이 173,472B에서 173,683B로 는다.
- 웹 전체 945개(있던 941개와 더한 4개), 타입 검사, 의존 규칙, Biome이 통과했다. 있던 테스트의 단언은 고치지 않았다.

## 대가와 한계

- 칸이 폼과 어떻게 이어지는지 보려면 파일 하나를 더 연다.
- 문구 묶음의 키가 칸의 이름과 같아야 한다. 폼 스키마에 있는 칸의 문구를 묶음에 적지 않으면 타입 오류가 아니라 Valibot의 기본 문구가 보인다. 전에도 같았다.
- Safari, Firefox, 휴대전화에서는 보지 않았다.
- 사용자에게 보이는 이득은 없다.

## 완료 기준

- [x] 아홉 곳이 `FormTextField`를 쓰고, 네 파일에 `fieldErrorMessage`가 남지 않는다
- [x] 실제 Chrome에서 폼의 HTML과 접근성 속성이 main과 같다
- [x] 글자가 아닌 칸을 넘기면 컴파일 오류다
- [x] 가입의 이름 칸에 다른 문구가 보이면 테스트가 실패한다
- [x] 변이 / 웹 전체 테스트 / typecheck / lint:deps / biome

## 대화 기록

> **사용자**(2026-12-12): 좋아 계속하고싶어 이번엔 리퍅토링이 아니라 기존 기능의 성능 개선 또는 문제해결 그리고 사람 인지부하 고려된 코드 그리고 가독성과 확장성을 고려하도록 갸선하고싶다. 리팩토링이 아님 화면의 기능 변경은 없고 내부 동작이 달라져도됨 이때 작업 원칙과 코드 작성원칙은 리팩토링과 같음 내가 멈추라고 할때까지하자
>
> **사용자**(2026-12-30): 브랜치 남은거 보고안햐도 되고 한회차만 진행하자

> **Claude(개발)**: T375 설계에 동의합니다. main ad4fc9a에서 아홉 곳의 네 줄은 문구 이름(`messages.X`)만 다르고 나머지가 같습니다. 바로 구현하겠습니다.
>
> 두 가지는 시안과 다르게 하겠습니다. 화면과 범위는 그대로입니다.
>
> - **문구 고르기:** 칸마다 `messages.email`처럼 고르지 않고 문구 묶음을 통째로 넘깁니다. 부품이 칸의 이름(`field.name`)으로 고르므로 다른 칸의 문구를 넘기는 실수가 생길 자리가 없어집니다. 문구 묶음의 키는 이미 폼 스키마의 칸 이름에서 나옵니다.
> - **가입의 이름 칸 테스트:** 설계는 그 문구가 화면에 나올 수 없다고 했는데, 코드로는 나옵니다. 이메일을 틀리게 적고 한 번 제출한 뒤 이름을 지우면, 제출 뒤에는 고칠 때마다 검증하므로 "이름" 문구가 보입니다. 이 차례 그대로 작은 테스트를 넣고 main에서도 통과하는지 확인하겠습니다.

## 작업 로그

- 2026-12-30: 아홉 곳이 같은 코드인지 확인하고 `FormTextField`로 모았다. 가입의 이름 칸 테스트를 더했다. Chrome의 폼, 변이, 웹 전체 테스트를 CI의 임시 커밋으로 확인한 뒤 되돌렸다. 처음 돌린 변이에서 값을 안 넣는 것을 놓쳐, 처음 값이 보이는지 보는 단언을 더했다.
