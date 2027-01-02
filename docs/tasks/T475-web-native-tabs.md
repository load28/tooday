# T475 — 웹이 앱 탭바 자리를 비우고 앱이 누른 탭과 탭바 높이를 받는다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2027-01-02
- 완료: 2027-01-02

## 배경

2단계(네이티브 탭바와 뒤로 가기)의 웹 첫 조각이다. T474가 계약을 정했다. 설계는 [결정 5](../native-app-architecture.md#결정-5--탭바는-그리는-쪽만-바꾼다)와 [연결하기](../native-bridge-design.md#연결하기)에 있다.
지금 웹은 앱 안에서도 웹 탭바를 그리고, 앱이 보낸 이벤트를 듣는 길이 없다. `initialized`도 보내지 않는다.

## 작업 내용

- `protocol.ts`: 앱이 보낸 이벤트(`id` 없는 메시지)를 계약의 `params` 스키마로 검사해 `on(event, handler)`로 넘긴다. 모르는 이벤트, 틀린 `params`, `id`가 든 메시지는 버린다. 닫은 뒤에는 넘기지도 보내지도 않는다.
- `connection.ts`: 연결 답의 `tabBarHeight`를 연결에 남긴다.
- `__root.tsx`: 루트 loader가 User-Agent로 `nativeTabs`를 정한다. 서버는 요청 헤더(`requestDrawsNativeTabs`), 브라우저는 `navigator.userAgent`(`browserDrawsNativeTabs`)를 `drawsNativeTabs`로 읽는다. 브라우저 쪽은 앱 안에서 세션을 이은 뒤 `router.invalidate()`가 루트 loader를 다시 돌릴 때 쓰인다. 시험은 TanStack Start 플러그인 없이 돌아 서버 쪽만 타므로 두 함수를 따로 시험한다. 루트 화면이 그려진 뒤(하이드레이션 뒤) 앱과 이어졌으면 `initialized`를 한 번 보낸다.
- `_tabs/route.tsx`: `nativeTabs`면 웹 탭바 대신 앱 탭바 높이의 빈칸을 둔다. 높이는 `app/native-tabs.ts`의 저장소가 준다. 기본 56px, 연결 답의 값, `layout.changed`의 값 순서다.
- 탭 경로와 고르는 규칙을 `_tabs/-tabs.ts`로 떼어 웹 탭바와 `tab.selected`가 함께 쓴다. 이미 그 탭의 첫 화면이면 가지 않고, 상세에서 같은 탭을 누르면 목록으로 간다. `TAB_PATH`는 `satisfies Record<AppTab, string>`로 계약의 탭을 모두 갖는다.
- `router.tsx`: 앱과 이어지면 `tab.selected`로 탭을 열고 `layout.changed`로 높이를 바꾼다. 지금 경로는 `router.latestLocation`으로 읽는다.

`chrome.changed`, 시트 상태, `back.pressed`는 다음 태스크에서 한다.

## 완료 기준

- [x] `protocol.test.ts`: 맞는 이벤트를 넘김, 받지 않을 메시지 일곱을 버림, 그만 들으면 넘기지 않음, 닫은 뒤 넘기지도 보내지도 않음
- [x] `connection.test.ts`: 첫 탭바 높이를 남기고, 없으면 남기지 않고, 틀리면 `unknown`
- [x] `native-tabs.test.ts`, `-tabs.test.ts`, `router.test.ts`: 누른 탭을 엶, 첫 높이와 바뀐 높이, 틀린 높이는 버림, 끊은 뒤 받지 않음, 탭 규칙
- [x] `native-tab-bar-space.test.tsx`: 표시가 지금 버전이면 빈칸(기본 높이 → 83px), 없거나 다르면 웹 탭바, 앱과 이어지면 `initialized` 한 번
- [x] `native-tabs.test.ts`: 브라우저에서 읽는 표시의 참·거짓(지금 버전, 없음, 다른 버전)
- [x] `router.test.ts`: 연결 답의 첫 탭바 높이가 빈칸의 높이가 됨
- [x] `native-tab-bar-space.test.tsx`: 다시 그려도(`router.invalidate()`) `initialized`는 한 번
- [x] 웹 시험 전체, `typecheck`, `lint`, `check`, `lint:deps` 통과
- [x] 변이 셋(브라우저 쪽 판단을 늘 거짓으로, 첫 높이를 넘기지 않음, `initialized` 효과의 의존 목록을 뺌)이 잡혔다

## 대화 기록

> **사용자**(2027-01-02): 미룬것도 하고 다음 단계를 진행해

## 작업 로그

- 2027-01-02: 구현하고 시험했다.
- 2027-01-02: 리뷰 반영. 브라우저 쪽 표시 읽기를 떼어 시험했다(R1). 연결 답의 첫 높이를 `getRouter()`로 이어 시험했다(R2). 다시 그려도 `initialized`가 한 번인지 시험했다(S1). 변이와 검사 결과를 적었다(S2). 기본 높이 56px은 아직 재지 않았다.
