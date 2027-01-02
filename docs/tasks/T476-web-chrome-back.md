# T476 — 웹이 앱에 화면 상태를 알리고 앱의 뒤로 가기를 받는다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2027-01-02
- 완료: 2027-01-02

## 배경

2단계의 웹 두 번째 조각이다(앞 조각 T475). 앱은 탭바를 보이고 숨기며 어느 탭을 켤지, Android 뒤로 가기 콜백을 켤지를 웹의 `chrome.changed`로 정한다([결정 5](../native-app-architecture.md#결정-5--탭바는-그리는-쪽만-바꾼다), [뒤로 가기](../native-app-architecture.md#뒤로-가기)).
지금 웹은 시트가 열렸는지 한 곳에서 알 길이 없고, 앱의 `back.pressed`도 받지 않는다.

## 작업 내용

- `shared/ui/open-sheets.ts`: 열린 시트 목록. `BottomSheet`가 열려 있는 동안 등록하고, 닫히거나 사라지면 뺀다. `closeTopSheet`는 가장 나중에 연 시트의 마지막 `onClose`를 부른다. 웹의 모든 시트가 `BottomSheet`를 쓴다.
- `app/native-chrome.ts`:
  - `reportNativeChrome`: 지금 상태를 바로 한 번 보내고, 바뀔 때마다 전부를 보낸다. 같은 상태는 다시 보내지 않는다.
  - `handleNativeBack`: `back.pressed`에 시트가 열려 있으면 시트만 닫고, 없으면 돌아갈 화면이 있을 때 뒤로 간다.
  - `createNativeReady`: 앱과 이어졌으면 `initialized`를 보낸 뒤 상태를 보내기 시작한다. 한 번만 한다.
- `router.tsx`:
  - `nativeChromeSource`: `tab`은 `_tabs` 화면이고 앱이 탭바를 그릴 때만 있고, 아니면 `null`이다. `sheetOpen`은 열린 시트 목록, `canGoBack`은 `router.history.canGoBack()`이다. 이동이 끝날 때(`onResolved`)와 시트가 열리고 닫힐 때 다시 읽는다.
  - 라우터 문맥의 `announceNativeReady`를 루트 화면이 그려진 뒤 부른다(T475에서 루트가 직접 보내던 `initialized`를 옮겼다).
  - 앱과 이어지면 `back.pressed`를 듣는다.

## 완료 기준

- [x] `open-sheets.test.ts`, `bottom-sheet-open.test.tsx`: 나중에 연 시트부터 닫음, 두 번 빼도 안전, 열고 닫을 때 알림, 열린 동안만 목록에 있고 마지막 `onClose`를 부름, 사라지면 빠짐
- [x] `native-chrome.test.ts`: 처음 한 번과 바뀔 때 전부를 보냄, 칸 하나만 바뀌어도 보냄, 같은 상태와 그만둔 뒤는 보내지 않음, 뒤로 가기 세 경우, `initialized` 뒤 상태를 한 번만, 앱이 아니면 아무것도 하지 않음
- [x] `native-chrome-source.test.tsx`(실제 라우터): 탭·`null`·`canGoBack`, 시트, 웹이 탭바를 그리면 `null`
- [x] `router.test.ts`: 앱의 뒤로 가기가 시트를 먼저 닫고 없으면 뒤로 감
- [x] `native-tab-bar-space.test.tsx`: 루트가 그려진 뒤 준비를 한 번 알리고, 다시 그려도(`router.invalidate()`) 한 번
- [x] 웹 시험 전체, `typecheck`, `check`, `lint:deps` 통과
- [x] 변이 여섯(시트가 목록에 들지 않음, 뒤로 가기에서 시트를 먼저 닫지 않음, 탭바 표시를 보지 않음, 시트 변화를 듣지 않음, 준비 알림이 한 번이 아님, 라우터가 시트 닫기를 잇지 않음)이 잡혔다

## 대화 기록

> **사용자**(2027-01-02): 미룬것도 하고 다음 단계를 진행해

## 작업 로그

- 2027-01-02: 구현하고 시험했다.
