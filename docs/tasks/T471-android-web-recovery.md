# T471 — Android 앱이 렌더러가 죽거나 첫 문서를 못 받으면 되살리거나 오류 화면을 보인다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2027-01-02
- 완료: 2027-01-02

## 배경

1단계의 "오류·종료 복구"([뼈대 문서의 그 밖의 사건](../native-app-architecture.md#그-밖의-사건))가 Android 본 화면에 빠져 있다.
`WebShell`의 `WebViewClient`에는 `shouldOverrideUrlLoading`만 있어, 렌더러가 죽으면 `onRenderProcessGone`이 `false`로 끝나 앱도 죽는다. 첫 문서를 받지 못하면 WebView의 오류 문서가 그대로 보인다.
숨은 WebView(`WebSessionOpener`)는 둘 다 이미 다룬다.

## 작업 내용

- `WebShell`: `onRenderProcessGone`에서 WebView를 뷰에서 떼고 `destroy`한 뒤 `true`를 돌려주고 알린다. `onReceivedError`는 주 문서(`isForMainFrame`)일 때만 알린다. 버린 WebView로는 브리지 답을 보내지 않는다.
- `AppModel.webCrashed`: 웹 화면일 때만 본다. 앞선 죽음이 1분 안이면 오류 화면으로 가고 기록을 지운다. 아니면 시각을 적고, 열린 계정 화면을 `cancelled`로 닫고, 새 WebView로 웹을 다시 그린다. 쿠키 저장소가 같아 표를 새로 받지 않는다.
- `AppModel.webFailedToLoad`: 웹 화면이면 오류 화면으로 간다. "다시 시도"는 표부터 다시 한다.
- 다시 그리는 것은 웹을 새로 연 것으로 세지 않는다(`webOpens`). 같은 세션이므로 그사이 서버에서 성공한 계정 삭제는 웹 데이터를 지운다.
- `MainActivity`: 웹이 아닌 화면으로 갈 때와 액티비티가 끝날 때 WebView를 `destroy`한다. 지금 보이는 WebView가 보낸 알림만 받는다.
- 에뮬레이터 시험이 웹 서버 없이 돌던 것을 시험 안의 작은 서버(`WebOriginServer`)로 바꿨다. 첫 문서를 못 받으면 오류 화면이 되기 때문이다.

기각한 대안: 죽으면 표부터 다시 해 웹 세션을 새로 연다. 쿠키는 WebView를 버려도 남아 필요 없고, BFF가 느리면 복구도 늦어진다.

## 완료 기준

- [x] `AppModelRecoveryTest`: 첫 죽음은 표 없이 웹을 다시 그림, 1분 안의 두 번째는 오류 화면, 1분 뒤면 다시 그림, 다시 시도 뒤 첫 죽음은 다시 그림, 열린 계정 화면은 `cancelled`, 죽은 뒤 성공한 삭제도 웹 데이터를 지움, 웹이 아니거나 닫혔거나 막혔으면 그대로, 첫 문서 실패는 오류 화면
- [x] `WebRecoveryTest`(에뮬레이터 API 36): `chrome://crash`로 렌더러를 죽이면 새 WebView가 같은 주소를 연다, 1분 안에 두 번이면 오류 화면, 그림 하나만 못 받으면 웹이 그대로, 웹 주소가 답하지 않으면 오류 화면
- [x] JVM 시험, `compileDebugAndroidTestKotlin`, `lintDebug`, `assembleDebug`, `assembleRelease`, 에뮬레이터 시험 35개 통과
- [x] 변이 셋(주 문서 실패를 알리지 않음, 렌더러 죽음을 알리지 않음, 하위 자원 실패도 알림)이 에뮬레이터 시험에 잡혔다

## 대화 기록

> **사용자**(2027-01-02): 미룬것도 하고 다음 단계를 진행해

## 작업 로그

- 2027-01-02: 구현하고 JVM·에뮬레이터 시험으로 확인했다.
