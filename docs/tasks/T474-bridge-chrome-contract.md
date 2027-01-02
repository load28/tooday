# T474 — 브리지 계약에 탭바와 뒤로 가기 이벤트를 더한다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2027-01-02
- 완료: 2027-01-02

## 배경

2단계(네이티브 탭바와 뒤로 가기, [뼈대 문서의 단계](../native-app-architecture.md#단계))의 첫 조각이다. 웹과 두 앱이 같은 계약을 읽도록 먼저 `packages/shared`에 메시지를 정한다.
설계는 [결정 5](../native-app-architecture.md#결정-5--탭바는-그리는-쪽만-바꾼다), [뒤로 가기](../native-app-architecture.md#뒤로-가기), [이벤트 목록](../native-bridge-design.md#3-이벤트)에 있다.

## 작업 내용

- `APP_TABS`(`today`, `projects`, `insights`)와 `AppTab`.
- 탭 구성 버전 `NATIVE_TABS_VERSION = 1`과 User-Agent 표시 `TooDayTabs/1`. `drawsNativeTabs(userAgent)`는 표시가 User-Agent의 끝에 있고 버전이 같을 때만 참이다. 버전이 다르면 웹이 탭바를 그린다.
- `initialize`의 답에 `tabBarHeight`를 없어도 되는 칸으로 더한다. 설계대로 첫 높이는 여기에 싣고, 앱은 웹의 `initialized` 뒤부터 이벤트를 보낸다. 반드시 있는 칸으로 두면 이미 나간 1단계 앱의 답이 검사에서 떨어져 웹이 연결을 `unknown`으로 본다.
- 웹의 `notify`는 이벤트마다 계약의 `params`를 받는다. 빠지거나 틀리면 컴파일되지 않는다.
- 웹 → 앱 `chrome.changed`: `tab`(탭 또는 `null`), `sheetOpen`, `canGoBack`.
- 앱 → 웹(`nativeToWebEvents`): `tab.selected`(`tab`), `back.pressed`(빈 `params`), `layout.changed`(`tabBarHeight`, 0 이상의 유한한 수). 메시지 모양은 `nativeToWebEventSchema`이고 `id`가 있으면 이벤트가 아니다.
- 예시 JSON에 새 이벤트를 넣었다. 두 앱의 예시 시험은 `webToNativeEvents`를 답 없이 받는지만 보므로 그대로 통과한다.
- `haptics.play`는 진동을 붙일 때 정한다.

## 완료 기준

- [x] `native-bridge.test.ts`: 새 예시가 계약으로 풀림, 앱 → 웹 이벤트가 빠짐없이 나옴, 모든 탭과 `null`이 예시에 나옴, 모르는 칸은 받음, 모르는 탭·음수·무한·NaN·글자 높이·칸이 든 `back.pressed`·`id`가 든 메시지는 거절, User-Agent 표시의 참·거짓
- [x] `chrome.changed`의 틀린 칸, `null` 탭의 `tab.selected`, `initialize` 답의 틀린 `tabBarHeight`를 거절하고, `TooDayTabs/10`은 지금 버전이 아니다
- [x] 웹 `protocol.test.ts`: `notify`가 `params`를 싣고, 빠지거나 틀린 `params`는 `@ts-expect-error`로 컴파일되지 않음을 고정
- [x] `bun run typecheck`, `bun run lint`, Android `DispatcherTest` 통과

## 대화 기록

> **사용자**(2027-01-02): 미룬것도 하고 다음 단계를 진행해

## 작업 로그

- 2027-01-02: 계약과 예시, 시험을 더했다.
- 2027-01-02: 리뷰 반영. `notify`가 `params`를 받게 했다(R1). 거절 시험을 더했다(R2, S1). 첫 탭바 높이를 `initialize` 답의 없어도 되는 칸으로 정했다(R3). 인덱스 줄 순서를 고쳤다(S2).
