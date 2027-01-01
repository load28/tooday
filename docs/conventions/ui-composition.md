# UI 컴포넌트 조립 — 베이스 버튼 + Ark 프리미티브 + 슬롯 오버레이

## 규칙

새 인터랙티브 컴포넌트는 처음부터 만들지 않고 세 층을 조립한다
(Park UI 등 Ark 기반 디자인 시스템의 관례와 같다):

1. **동작·상태·접근성 = Ark UI 프리미티브.** 선택 상태, roving focus, aria
   배선은 직접 구현하지 않는다 — Dialog(BottomSheet), Field(Input),
   ToggleGroup(ColorSwatchGroup)처럼 해당 Ark 컴포넌트를 찾아 쓴다.
2. **클릭 가능한 엘리먼트 = 베이스 버튼(`BaseButton`) 재사용.** raw `<button>`을
   만들지 않는다 — Ark 파트가 버튼일 자리에는 `asChild`로 `BaseButton`을 병합한다.
   `BaseButton`은 리셋 + 인터랙션 계약(프레스 피드백·포커스 링·disabled·탭
   하이라이트)**만** 갖는다. 색·크기·모양은 없다. **버튼처럼 보여야 하면
   `Button`을 쓴다** — tone/shape/size와 로딩 슬롯은 `button.tsx`가 소유한다. `TabBar`(탭 아이템),
   `ColorSwatchGroup.Item`(스와치), `TaskCard`(본문·체크)가 `BaseButton` 조립 방식이다.
3. **컴포넌트 고유 스타일 = 베이스 뒤에 병합하는 스타일 객체.** `BaseButton`은 자기
   `styles.root`를 먼저 깔고 `sx`를 뒤에 놓으므로, 파생 컴포넌트가 넘긴 스타일이
   **항상 결정적으로 이긴다**(ui-styling.md의 병합 규칙 참고). 레이어를 쓰지 않는다.

누르는 동안 스프링으로 움직이는 효과는 `shared/ui/press-button.tsx`의 `PressButton`에 `effect`(쉴 때 값, 눌렀을 때 값,
스프링)로 준다. `Button`, `Card`, `Row`가 이것을 쓴다. `PressButton`은 누름을 React의 이벤트로 알고, 눌렀을 때만
`framer-motion`의 `animate`를 부른다. `motion.*`나 `m.*`로 단추를 만들지 않는다. 단추마다 이벤트를 직접 듣고 사라질 때
하나씩 떼어, 줄이 많은 목록을 치울 때 화면이 멈춘다(T381). 의존 규칙 둘이 이것을 막는다. 웹의 제품 코드는
`framer-motion`에서 `framer-motion/dom`만 가져오고(`web-framer-motion-only-dom-entry`), 그것도 이 파일만
가져온다(`web-framer-motion-only-in-press-button`). 타입은 `PressEffect`와 `PressButtonProps`를 쓴다.
`effect`는 모듈 상수로 둔다. 그릴 때마다 새로 만들면 누르는 동안 효과가 다시 시작한다.

Enter를 누르고 있으면 브라우저는 키가 되풀이될 때마다 단추를 누른다. 시트를 연 Enter가 시트 안에서 포커스를 받은 단추까지 누르지 않게,
`BaseButton`과 `PressButton`은 되풀이된 Enter를 누름으로 보지 않는다(`shared/ui/held-enter.ts`, T383). raw `<button>`에는 이 규칙이 없다.

글자 칸에서 Enter를 누르고 있으면 브라우저는 키가 되풀이될 때마다 폼을 제출한다. 보내는 동안은 잠긴 단추가 막지만, 서버가 거절해 단추가
풀리면 또 보낸다. 그래서 `Input`도 되풀이된 Enter로는 폼을 제출하지 않는다(T389). 한 줄 글자를 받는 칸은 raw `<input>`이 아니라 `Input`이나
그것을 쓰는 `TextField`, `NumberInput`으로 만든다. 웹에서 raw `<input>`은 Biome의 `noRestrictedElements`가 막는다(T407). Enter로 줄을 바꾸는 칸에는 이 규칙을 쓰지 않는다.

폼의 `TextField`는 `shared/form-text-field.tsx`의 `FormTextField`로 잇는다. `field`와 `useFormMessages`의 결과를
넘기면 값, 칸을 떠난 때, 바뀐 글자, 칸의 이름으로 고른 오류 문구를 이어 준다(T375).

비밀번호 칸은 `PasswordInput`으로만 그린다. 폼에서는 그것을 쓰는 `PasswordField`를 `FormPasswordField`로 잇는다. `Input`과
`TextField`의 `type`은 `InputType`(text·email·number·time)만 받아 password를 줄 수 없고, `PasswordInput`의 props에는 `maxLength`가 없으며
자동 완성 이름은 `current-password`와 `new-password`만 받는다. Ark의 `Field`(`@ark-ui/react/field`와 그것을 다시 내보내는 `@ark-ui/react`)는
`shared/ui/field.tsx`와 `input.tsx`만 가져오게 의존 규칙 `web-ark-field-only-in-shared-ui`가 막는다. 비밀번호는 가려져 있어 잘려도 보이지 않으므로, 상한은 칸이 자르지 않고
스키마의 문구로 알린다(T407, [NIST SP 800-63B-4 §3.1.1.2](https://pages.nist.gov/800-63-4/sp800-63b/authenticators)).

상태에 따라 바뀌는 시각 요소는 JS 조건부 렌더가 아니라 Ark가 붙이는
`data-state`로 처리한다 — 스타일 안에서 `:is([data-state="on"])` 조건을 쓴다.
그 상태가 **자손**에 반영돼야 하면 조상이 변수를 내려보내고 자손이 읽는다
(ui-styling.md의 「자손 스타일」). 예: `ColorSwatchGroup.Item`이
`swatch.indicatorOpacity`를 0↔1로 바꾸고 `Indicator`는 그 변수를 opacity로 읽는다.

**토글(선택) 동작이 필요한 버튼**은 선택 상태를 prop으로 수동 배선하지 않고
Ark `ToggleGroup`으로 감싼다. 룩에 따라 안에 넣는 것이 갈린다:

- 버튼 룩이면 `Button` — 선택 룩은 Button tone의 `ON`이 처리 (예: 시간 알약).
- 고유 룩이면 `BaseButton` + 오버레이의 `ON` (예: 색 스와치, 상태 세그먼트).

## 예 — ColorSwatchGroup

```tsx
// 상태·a11y: Ark ToggleGroup (단일 선택이면 radiogroup/radio 시맨틱 자동 적용)
<ToggleGroup.Item value={value} asChild>
  {/* 리셋·프레스·포커스 링: 베이스 버튼. 스와치 고유 스타일(치수·색)은 sx로 뒤에 병합돼 결정적으로 이긴다 */}
  <BaseButton sx={[styles.item, tones[tone]]}>{children}</BaseButton>
</ToggleGroup.Item>
```

## 안티패턴

- raw `<button>` + 인라인 style로 버튼을 처음부터 만들기 — 프레스·포커스·
  disabled 처리가 누락되고 룩이 흩어진다. 리셋(border/background/cursor 등)을
  스타일 객체에 손으로 다시 쓰는 것도 같은 안티패턴이다 — `BaseButton`을 조립한다.
- 버튼 룩이 필요한 자리에 `BaseButton` + 수제 tone/size 오버레이 — tone/shape/size는
  `Button`이 한 곳에서 소유한다. `<Button asChild>`나 variant prop으로 해결한다.
- 선택 상태를 `selected` prop으로 수동 배선 — Ark 프리미티브가 있으면 상태
  머신·키보드 내비게이션·aria까지 함께 온다.
- 베이스 스타일을 `sx`보다 뒤에 놓기 — `stylex.props(sx, styles.root)`처럼 순서를
  뒤집으면 사용처가 아무것도 못 덮는다. 항상 `props(베이스…, sx)` 순서를 지킨다.
