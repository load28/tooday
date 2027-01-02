# T467 — Android 앱이 account.open으로 비밀번호 변경과 계정 삭제 화면을 연다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2027-01-02
- 완료: 2027-01-02

## 배경

iOS의 T465와 같은 자리다. 웹 설정은 앱이 `account.open`을 알리면 앱 화면을 연다(T463). Android 세션의 계정 명령(T466)을 화면과 브리지로 잇는다.

## 작업 내용

- `AppModel`에 `account.open` 처리기를 둔다. 화면 이름이 계약에 없으면 `invalidParams`, 웹 화면이 아니면 `unavailable`, 이미 열려 있으면 `busy`다. 사람이 끝낼 때까지 답을 미룬다.
- 비밀번호를 바꾸면 표를 받아 숨은 WebView로 웹 세션을 다시 만든 뒤 `completed`로 답한다. 다시 만들지 못해도 `completed`다.
- 계정을 지우면 WebView의 저장소와 쿠키를 모두 지우고 `completed`로 답한 뒤 로그인 화면으로 간다.
- 취소·뒤로 가기·세션 끝·웹을 떠남(앱 세션 끝, 최소 버전 막음)·화면 닫힘이면 `cancelled`다. 명령이 도는 동안은 취소할 수 없다. 명령 중 앱 세션이 끝났으면 `cancelled`로 답하고 로그인 화면으로 간다.
- `AccountForm`: 검사와 문구는 웹·iOS(T465)와 같다. 화면은 웹 위의 전체 화면 `ComponentDialog`다. 뒤로 가기는 `onBackPressedDispatcher`로 받아 Android 16의 예측 뒤로 가기에서도 취소로 답한다. 시스템 바·노치·키보드 인셋만큼 안쪽에 그린다. 삭제는 경고 → 비밀번호 확인 두 단계다.

## 완료 기준

- [x] `AccountFormTest`(검사, 한계값, 오류 문구), `AppModelBridgeTest`(변경 뒤 웹 세션, 다시 만들지 못해도 완료, 검사·거절이면 남음, 삭제 뒤 웹 데이터·로그인 화면, 세션이 끝난 명령, 하나만·웹에서만·화면 이름, 세션 끝·닫힘, 앱 세션 끝·막음, 도는 동안 취소 불가, 능력 목록)
- [x] JVM 시험 전체, `compileDebugAndroidTestKotlin`, `lintDebug`, `assembleDebug`, `assembleRelease` 통과. 변이 열넷이 잡혔다
- [ ] 에뮬레이터 시험(`connectedDebugAndroidTest`)은 지금 도는 보류 확인 묶음이 에뮬레이터를 쓰고 있어 그 뒤에 돌린다(`.claude/pending-simulator-checks.md`)
- [ ] 에뮬레이터 손 확인

## 대화 기록

> **사용자**(2027-01-02): 멈추지말고 계속진행해 알아서 네이티브 앱 연동을 마무리해라

## 작업 로그

- 2027-01-02: 화면과 처리기를 만들었다. T466 위에서 작업했다.
- 2027-01-02: 리뷰 반영. 뒤로 가기를 `onBackPressedDispatcher`로(R1), 인셋(R2), 새 비밀번호 8자 한계값(R3), 문서의 확인 목록(R4), 변경 뒤 표가 로그아웃·명령 중 웹을 떠남·다시 연 세션을 갱신으로 셈·데이터를 지운 뒤 답함 시험(S1), import 정리(S2).
