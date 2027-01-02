# T477 — iOS 앱이 웹의 이벤트를 받고 웹에 이벤트를 보내며 화면 상태를 기억한다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2027-01-02
- 완료: 2027-01-02

## 배경

2단계의 iOS 첫 조각이다. 탭바를 그리기 전에 브리지가 웹 → 앱 이벤트(`initialized`, `chrome.changed`)를 받고, 앱 → 웹 이벤트(`tab.selected`, `layout.changed`)를 보낼 수 있어야 한다([연결하기](../native-bridge-design.md#연결하기), T474 계약).
지금 iOS의 `Dispatcher`는 `id`가 없는 메시지를 모두 버리고, 앱이 먼저 웹에 보내는 길이 없다.

## 작업 내용

- `Dispatcher`: `id` 칸이 아예 없는 메시지는 이벤트로 보고 `events`의 처리기에 `params`를 넘긴다. 답하지 않는다. `id: null`은 버린다(Android와 같다). `initialize`의 답에 `initializing()`이 준 `tabBarHeight`를 있을 때만 싣는다.
- `WebViewTransport.notify`: 앱 → 웹 이벤트를 답과 같은 길(`tooday:native` 이벤트)로 보낸다. 출처 검사도 같다.
- `WebChromeModel`: 웹이 `initialized`를 보낸 뒤의 `chrome.changed`만 받는다. 틀린 상태는 버리고 앞 상태를 둔다. 새 `initialize`와 새 문서(`didCommit`)에서 처음으로 되돌린다. 탭바는 준비됐고 탭이 있고 시트가 닫혔을 때만 보이고, 쓸어서 뒤로는 시트가 닫혔을 때만 켠다.
- `WebShell`: 모델과 `tabBarHeight`를 갖고, `notify`는 웹이 준비된 뒤에만 보낸다. 탭바 화면과 `tabBarHeight` 값은 다음 태스크에서 붙인다.
- 렌더러가 죽을 때 상태를 되돌리는 것은 T472가 머지된 뒤 탭바 태스크에서 더한다. 그 전에도 다시 읽은 문서의 `didCommit`이 되돌린다.

## 완료 기준

- [x] `DispatcherTests`: 이벤트를 답 없이 넘김, `id: null`·숫자 `id`·다른 버전·모르는 이벤트는 넘기지 않음, `id`가 있으면 모르는 메서드로 답함, `initialize` 답의 `tabBarHeight`는 있을 때만
- [x] `WebChromeModelTests`: 준비 전 상태는 무시, 탭·시트에 따른 탭바와 쓸기, 틀린 상태 여섯은 버림, 모르는 칸은 받음, 새 문서에서 되돌림
- [x] `WebShellEventTests`(시뮬레이터): 첫 높이를 답에 싣고 상태를 따름, 준비 전에는 보내지 않음, 새 `initialize`와 새 문서에서 되돌림
- [x] `xcodebuild test` 전체 통과
- [x] 변이 다섯(`id: null`도 이벤트로 봄, 준비 전 상태를 받음, 준비 전에도 보냄, `initialize`에서 되돌리지 않음, `didCommit`에서 되돌리지 않음)이 잡혔다

## 대화 기록

> **사용자**(2027-01-02): 미룬것도 하고 다음 단계를 진행해

## 작업 로그

- 2027-01-02: 구현하고 시뮬레이터에서 확인했다.
