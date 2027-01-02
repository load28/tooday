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
- 웹 → 앱 `chrome.changed`: `tab`(탭 또는 `null`), `sheetOpen`, `canGoBack`.
- 앱 → 웹(`nativeToWebEvents`): `tab.selected`(`tab`), `back.pressed`(빈 `params`), `layout.changed`(`tabBarHeight`, 0 이상의 유한한 수). 메시지 모양은 `nativeToWebEventSchema`이고 `id`가 있으면 이벤트가 아니다.
- 예시 JSON에 새 이벤트를 넣었다. 두 앱의 예시 시험은 `webToNativeEvents`를 답 없이 받는지만 보므로 그대로 통과한다.
- `haptics.play`는 진동을 붙일 때 정한다.

## 완료 기준

- [x] `native-bridge.test.ts`: 새 예시가 계약으로 풀림, 앱 → 웹 이벤트가 빠짐없이 나옴, 모든 탭과 `null`이 예시에 나옴, 모르는 칸은 받음, 모르는 탭·음수·무한·NaN·글자 높이·칸이 든 `back.pressed`·`id`가 든 메시지는 거절, User-Agent 표시의 참·거짓
- [x] `bun run typecheck`, `bun run lint`, Android `DispatcherTest` 통과

## 대화 기록

> **사용자**(2027-01-02): 미룬것도 하고 다음 단계를 진행해

## 작업 로그

- 2027-01-02: 계약과 예시, 시험을 더했다.
