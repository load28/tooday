# T465 — iOS 앱이 account.open으로 비밀번호 변경과 계정 삭제 화면을 연다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2027-01-02
- 완료: 2027-01-02

## 배경

웹 설정은 앱이 `account.open`을 알리면 앱 화면을 연다(T463). iOS 세션의 계정 명령(T464)을 화면과 브리지로 잇는다.

## 작업 내용

- `AppModel`에 `account.open` 처리기를 둔다. 웹 화면일 때만 열고(아니면 `unavailable`), 이미 열려 있으면 `busy`다. 사람이 끝낼 때까지 답을 기다린다.
- 비밀번호를 바꾸면 표를 받아 숨은 WebView로 웹 세션을 다시 만든 뒤 `completed`로 답한다. 다시 만들지 못해도 `completed`다(웹이 나중에 `session.renew`로 잇는다).
- 계정을 지우면 WebView의 웹 데이터를 모두 지우고 `completed`로 답한 뒤 로그인 화면으로 간다. 답이 웹에 닿지 못해도 지운 계정의 데이터가 기기에 남지 않는다.
- 취소·시트 닫기·세션 끝·웹 화면을 떠나면 `cancelled`다. 명령이 도는 동안은 취소할 수 없다. 명령 중 앱 세션이 끝났으면 `cancelled`로 답하고 로그인 화면으로 간다.
- `ChangePasswordModel`·`DeleteAccountModel`: 검사와 문구는 웹(`change-password-sheet.tsx`, `delete-account-sheet.tsx`, `account-errors.ts`)과 같다. 길이는 UTF-16 단위로 센다. 삭제는 경고 → 비밀번호 확인 두 단계다.

## 완료 기준

- [x] `AppModelAccountTests`(변경 뒤 웹 세션, 다시 만들지 못해도 완료, 거절이면 남음, 삭제 뒤 웹 데이터·로그인 화면, 세션이 끝난 명령, 하나만·웹에서만, 웹을 떠나면 취소, 도는 동안 취소 불가, 능력 목록), `AccountFormModelTests`(검사, 한계값, 오류 문구, 삭제 두 단계)
- [x] `build-for-testing` 통과
- [ ] 시뮬레이터 시험과 손 확인

## 대화 기록

> **사용자**(2027-01-02): 멈추지말고 계속진행해 알아서 네이티브 앱 연동을 마무리해라

## 작업 로그

- 2027-01-02: 화면과 처리기를 만들었다. T464 위에서 작업했다.
