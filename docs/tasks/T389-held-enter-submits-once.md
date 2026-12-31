# T389 — 글자 칸에서 Enter를 누르고 있어도 폼은 한 번만 제출된다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-31
- 완료: 2026-12-31

## 배경

T383이 "다루지 않는다"고 남긴 것이다. 글자 칸에서 Enter를 조금 길게 누르면, 서버가 거절할 때마다 폼이 다시 제출된다. 보내는 동안에는 단추가 잠겨
막히지만, 거절돼 단추가 풀리면 되풀이된 Enter가 또 보낸다. 글자 칸의 Enter는 폼의 기본 단추를 누른 것으로 치고, 그 단추가 잠겨 있으면 제출하지
않기 때문이다([HTML, implicit submission](https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#implicit-submission)).

비밀번호를 한 번 틀리고 Enter를 2초 누르면 15분에 다섯 번인 재확인 한도를 한꺼번에 다 쓴다. 그 뒤로는 한도가 풀릴 때까지 맞는 비밀번호로도 바꾸거나
지울 수 없다.

## 작업 내용

목적 하나: **한 번 누른 Enter는 한 번의 제출이다.** T383이 단추에 세운 규칙을 글자 칸에도 둔다.

- `shared/ui/held-enter.ts`: `ignoreHeldEnter(onKeyDown)`은 부르는 쪽의 `onKeyDown`을 먼저 부르고, 되풀이된 Enter면 `preventDefault()`를 한다.
  되풀이인지는 T383처럼 [`KeyboardEvent.repeat`](https://developer.mozilla.org/docs/Web/API/KeyboardEvent/repeat)으로 안다.
- `input.tsx`: `ignoreHeldEnter`를 쓴다. 웹에서 글자를 받는 칸은 모두 `Input`을 거친다(`TextField`, `FormTextField`, `NumberInput`, 업무 제목,
  일정 시트의 시각).
- `base-button.tsx`: 같은 처리를 직접 적던 것을 `ignoreHeldEnter`로 바꾼다. 동작은 같다.
- `ui-composition.md`의 누름 절.
- `scripts/chrome.ts`의 `holdEnter`에서 단추에 포커스를 주는 일을 `focusButton`으로 떼고 `focusInput`을 더한다. `signed-in-screens.test.ts`에 테스트 하나.

### 시안과 다른 것

시안은 `BaseButton`에 있는 처리를 `Input`에 한 번 더 적었다. 같은 규칙을 두 번 적지 않게 `ignoreHeldEnter` 하나로 두고 둘이 함께 쓴다.
`PressButton`은 되풀이가 아닌 Enter에서 누름 효과를 시작해야 해 `isHeldEnter`를 그대로 쓴다.

### 기각한 대안

| 방법 | 까닭 |
| --- | --- |
| 폼 여섯을 감싸는 공용 `Form`에서 막기 | 규칙은 칸의 것이라 칸에 두면 한 곳에서 끝나고 T383과 같은 자리다 |
| 실패한 뒤 잠깐 제출을 막기 | 시간에 기댄다. 빨리 고쳐 다시 누르는 진짜 제출도 버린다 |
| 서버 오류를 칸의 오류로 붙여 제출을 막기 | 화면의 문구 자리가 바뀌고, 망이 끊긴 경우는 막지 못한다 |
| 문서 전체에 keydown 리스너 하나 | 규칙이 부품 밖에 숨는다(T383에서 기각) |
| 한글 조합이 끝난 것을 기억해, 바로 다음 Enter는 되풀이여도 제출하게 두기 | 확정한 뒤의 첫 Enter가 되풀이로 표시될까 걱정해 넣었다가 거뒀다. 진짜 입력기로 재니 그렇지 않았다(아래) |

## 확인한 것

**진짜 Chrome에서**([실행](https://github.com/load28/tooday/actions/runs/52888131753)의 chrome_main과 chrome_fix). CI의 Chrome, 운영 빌드, 390×844. 키는
DevTools로 넣었고, 처음 누른 0.5초 뒤부터 30ms마다 되풀이했다. 경우마다 한 번 쟀다. 되풀이가 시작되는 때와 간격은 사용자의 운영체제 설정을 따른다.
표의 수는 보낸 요청의 수다.

| 한 일, Enter를 누른 시간 | main ba4a87c | T389 |
| --- | --- | --- |
| 틀린 비밀번호로 비밀번호 변경, 2초 | 40번(403 다섯, 429 서른다섯) | 1번 |
| 틀린 비밀번호로 계정 삭제, 2초 | 40번(403 다섯, 429 서른다섯) | 1번 |
| 망이 끊긴 채 새 업무, 새 프로젝트, 2초 | 각각 9번 | 각각 3번(한 번의 제출을 세 번까지 보낸다) |
| 위의 네 가지, 0.5초 | 1번, 1번, 3번, 3번 | 같다 |
| 정상인 새 업무, 새 프로젝트, 0.5초와 2초 | 1번 | 같다 |
| 업무 상세의 제목을 고치고 Enter, 1.5초 | 저장 1번 | 같다 |

**한글 조합**. 리뷰가 CI에서 운영체제에 들어 있는 한글 입력기(두벌식)를 켜고 운영체제의 키 입력으로 쳤다
([Windows의 Chrome](https://github.com/load28/tooday/actions/runs/52889767635), [Edge와 Safari](https://github.com/load28/tooday/actions/runs/52890126891), [Firefox와 macOS의 Chrome](https://github.com/load28/tooday/actions/runs/52890412408)).
폼과 글자 칸이 하나씩 있는 시험 페이지이고, 이 태스크의 코드는 넣지 않았다. 한 번 누르기는 여섯 번, 누르고 있기는 한 번 쟀다.

| 환경 | 한글을 치고 Enter 한 번 | 확정한 Enter를 계속 누르기 |
| --- | --- | --- |
| Windows Server 2025의 Chrome, Edge, Firefox 162 | 여섯 번 모두 확정한 뒤의 Enter가 `repeat: false`, 제출 1번 | 첫 Enter만 `false`, 그 뒤 `true` |
| macOS 26.7의 Chrome 159, Safari | 같다 | 같다 |

Chrome, Edge, Firefox는 확정한 뒤 keydown을 한 번 더 보내고, 그것이 `repeat: false`다. Safari는 keydown이 하나뿐이고 역시 `false`다.
이 코드는 `repeat: true`인 Enter만 막으므로, 이 순서라면 한 번 누르든 계속 누르든 한 번 제출한다. 순서에서 이끌어 낸 결론이고, 앱에 이 코드를 넣고 진짜 입력기로
치지는 않았다. 앱에서는 DevTools로 조합을 흉내 내어 쟀다(chrome_main과 chrome_fix). 조합을 확정한 Enter만으로는 새 업무를 제출하지 않고, 새로 누른 Enter는
한 번 제출하며, 업무 제목의 저장 횟수도 main과 같다.

**테스트와 변이**. 웹 전체 1,022개, typecheck, 의존 규칙, biome이 통과한다(main 3cab890을 받은 뒤, [실행](https://github.com/load28/tooday/actions/runs/52891000214)). Chrome 화면 테스트 69개는
52888131753에서 통과했다.

- `held-enter.test.tsx`는 틀리게 고친 열넷을 모두 잡는다(52891000214의 mut): `Input`, `BaseButton`, `PressButton` 가운데 하나만 고침을 빼기(셋), 부르는 쪽을
  부르는 것과 막는 것의 순서를 뒤집기(공용 함수와 `PressButton`, 둘), `Input`이나 `BaseButton`이 부르는 쪽의 처리를 안 잇기(둘), 부르는 쪽이 덮어쓰기, 모든 Enter를
  막기, 되풀이된 모든 키를 막기, 전파만 막기, 공용 함수가 부르는 쪽을 안 부르기, 되풀이된 것만 또는 되풀이가 아닌 것만 부르는 쪽에 알리기(둘).
- 새 Chrome 테스트는 `Input`의 고침을 빼면 제출이 두 번이 되어 실패한다. 52888131753에서 세 번 돌렸고, 앞의 두 번이 그렇게 실패했다. 세 번째는 이 테스트에 닿기 전에
  준비 단계에서 실패했다.

## 대가와 한계

- 글자 칸에서 Enter를 누르고 있어 여러 번 제출하던 것이 한 번이 된다. 웹의 폼을 읽어 보니 일부러 그렇게 쓰는 곳은 없다.
- 떼었다가 다시 누르면 다시 제출된다. 틀린 비밀번호로 다섯 번 따로 누르면 한도에 걸리는 것은 그대로다.
- `Input`을 거치지 않는 raw `<input>`은 막지 못한다. 지금 웹에는 없다.
- 요청의 수를 잰 표는 Chrome에서만 쟀다. Safari, Firefox에서는 한글을 확정한 뒤의 키 순서만 쟀다.
- 휴대전화, Linux의 한글 입력기, 다른 회사의 입력기는 재지 않았다. Windows의 이전 버전 입력기는 레지스트리 값을 넣고 잰 결과가 같았지만, 정말 이전 버전으로
  바뀌었는지는 확인하지 못했다.

## 완료 기준

- [x] 위 표의 거절되는 경우에서 제출이 한 번이다
- [x] 변이를 잡고, 새 Chrome 테스트가 고침을 빼면 실패한다
- [x] typecheck / 웹 테스트 / lint:deps / biome, `ui-composition.md`

## 대화 기록

> **사용자**(2026-12-23): 회차에 4개를 수향하도록하고 3,4번같은 내용도 골고르 포함시키도록하자 지금은 너무 편향됨
>
> **사용자**(2026-12-31): 2개 회차 더 진행하자.

> **Claude(코디네이터, 설계 전달)**: tooday 121회차의 개발 thread입니다. 태스크 T389 하나를 구현해 PR을 엽니다. 답은 한국어 존댓말로 짧게 적어 주세요.
>
> 목적: 글자 칸에서 Enter를 누르고 있어도 폼이 한 번만 제출되게 합니다(웹). 단추에 세운 규칙(T383, #402)을 글자 칸 부품 Input에도 둡니다.
>
> [중략]
>
> - Input을 쓰는 곳 전부에서 정상인 Enter(첫 누름, 업무 제목 저장, 한글 조합 중의 Enter)가 그대로인지, 부르는 쪽의 onKeyDown을 덮어쓰지 않는지.
> - T383의 규칙과 같은 것을 두 번 적지 않고 읽기 쉬운 모양인지.
> - 문서 문장은 실제로 막는 범위(떼었다 다시 누르는 것은 안 막음, 재지 않은 브라우저)와 정확히 맞게.
>
> [중략]

> **Claude(개발)**: 설계에 동의합니다. 문제와 고칠 자리(`Input`)가 지금 main 코드와 맞고, 글자를 받는 칸은 모두 `Input`을 거칩니다. 이어서 구현하겠습니다.
>
> 시안과 두 가지를 다르게 하려고 합니다.
>
> - **규칙은 한 번만 적기:** 시안대로면 `BaseButton`과 `Input`에 똑같은 처리가 두 번 생깁니다. `held-enter.ts`에 함수 하나로 두고 둘이 함께 쓰게 하겠습니다. `PressButton`은 누름 효과가 갈려 그대로 둡니다.
> - **한글 조합 재기:** 시안의 측정에 없던 것이라, 조합 중의 Enter로 폼 제출과 업무 제목 저장이 main과 같은지 Chrome에서 재겠습니다.
>
> T387과 겹치는 파일은 없습니다. 시간 시트의 시각 칸은 `Input`을 쓰지만 `task-fields.tsx`는 고치지 않습니다.

> **Claude(코디네이터, 리뷰 중계)**: R1. 한글 조합을 확정한 직후의 Enter는 되풀이로 표시돼도 한 번은 제출해야 한다.
>
> [중략]
>
> - 제안한 방법: Input이 compositionend를 기억해, 그다음 Enter 한 번은 되풀이여도 막지 않습니다. 그 뒤의 되풀이는 막습니다. BaseButton은 그대로입니다.
>
> [중략]

> **Claude(개발)**: R1에 동의합니다. 조합을 확정한 직후의 Enter는 되풀이로 표시돼도 한 번 제출되게 고치겠습니다.
>
> [중략]

> **Claude(코디네이터)**: 결정입니다: R1을 거두고 코드를 b62ac79의 모양으로 되돌려 주세요. Windows의 Chrome·Edge·Firefox와 macOS의 Chrome·Safari에서 진짜 한글 입력기로 재니, 다섯 환경 모두 확정 뒤의 첫 Enter가 repeat: false였습니다.
>
> [중략]

## 작업 로그

- 2026-12-31: 설계에 동의하고 구현했다. Chrome의 동작과 변이는 CI의 임시 커밋으로 재고 되돌렸다.
- 2026-12-31: 리뷰의 R1로 한글 조합을 따로 다루는 처리를 넣었다가, 진짜 입력기의 실측을 받아 거뒀다. 부르는 쪽을 먼저 부르는 순서를 테스트로 고정했다.
