# T463 — 앱 안의 웹 설정이 비밀번호 변경과 계정 삭제를 앱 화면으로 연다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2027-01-02
- 완료: 2027-01-02

## 배경

설계는 앱 안에서 비밀번호를 네이티브 화면에서만 넣게 한다(`account.open`). 계약(`packages/shared`)과 BFF(네이티브에 새 토큰을 주는 `auth.changePassword`, Bearer로 부르는 `auth.deleteAccount`)는 있고, 웹 설정은 앱 안에서도 웹 시트를 연다.

## 작업 내용

- `app/native-bridge/account-open.ts`: 앱이 `account.open`을 알렸으면 고른 화면을 보내고 답(`completed`·`cancelled`)을 돌려준다. 브라우저이거나 알리지 않았거나 이어졌는지 모르면 `not-in-app`이다. 오류나 틀린 답은 `failed`다. 시간 제한은 없다(`NATIVE_TIMEOUTS_MS`의 `null`).
- 라우터 문맥 `openAccountScreen`: 계정 삭제가 `completed`면 웹 세션과 사용자 데이터를 비운다(`endSession`). 앱이 로그인 화면을 맡으므로 웹은 옮기지 않는다.
- 설정 > 보안: 두 버튼이 먼저 앱에 묻는다. `not-in-app`이면 지금처럼 웹 시트를 연다. 비밀번호 변경이 `completed`면 웹과 같은 안내를, `failed`면 일반 오류 문구를 보인다. 답을 기다리는 동안 두 버튼을 막는다.
- 기능 층은 앱 층을 가져올 수 없어 설정 화면은 자기 함수 타입(`OpenAccountScreen`)을 두고, 라우터에서 넣을 때 두 타입이 맞는지 컴파일러가 본다.

## 완료 기준

- [x] `account-open.test.ts`(브라우저·모름·알리지 않음, 고른 화면과 답, 시간 제한 없음, 오류·틀린 답), `settings-security.test.tsx`(앱이면 시트·요청 없음, 안내, 오류 문구, 기다리는 동안 막음), `router.test.ts`(삭제 완료만 세션을 비움)
- [x] 웹 시험 전체, typecheck, biome, lint:deps 통과. 변이 둘(완료면 항상 비우기, 버튼 막음 빼기)이 잡혔다
- [ ] 앱 쪽 화면은 iOS·Android 태스크에서 만든다

## 대화 기록

> **사용자**(2027-01-02): 멈추지말고 계속진행해 알아서 네이티브 앱 연동을 마무리해라

## 작업 로그

- 2027-01-02: 웹 연동을 만들었다.
