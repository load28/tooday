# T461 — iOS 앱이 켤 때 최소 버전을 읽고 너무 낡았으면 막는다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2027-01-02
- 완료: 2027-01-02

## 배경

설계(`docs/native-bridge-design.md` 8절 "호환과 출시")는 너무 낡은 앱을 막게 한다. `pub.appConfig`의 `minSupportedAppVersion.ios`가 최소 버전이고(T418), 로그인 없이 읽는 공개 조회라 앱이 켤 때 직접 읽는다. 읽지 못하면 막지 않는다. 지금은 앱에서 읽고 막는 코드가 없다.

## 작업 내용

- `AccountAPI.minimumIOSVersion()`: `GET {BFF}/trpc/pub.appConfig`를 읽어 `minSupportedAppVersion.ios`를 돌려준다. 실패·5xx·읽을 수 없는 답·네트워크 오류는 `nil`이다.
- `App/AppVersion.swift`: 점으로 나눈 정수 셋(정수마다 1~5자리, BFF 설정과 같다)을 자리마다 숫자로 견준다(`10.0.0` > `9.0.0`, deployment.md). 어느 한쪽을 읽을 수 없으면 막지 않는다.
- `AppModel.checkVersion()`: 켤 때 시작과 나란히 돈다. 시작을 기다리게 하지 않으려는 것이다(느린 망에서 최대 30초). 앱 버전(`CFBundleShortVersionString`)이 최소보다 낮으면 "업데이트 필요" 화면으로 바꾸고, 그 뒤 어떤 전환(늦게 끝난 시작, 로그인 등)도 그 화면을 벗어나지 못한다.
- 업데이트 화면은 문구만 보인다. App Store 주소(앱 id)가 아직 없어 버튼은 출시 때 더한다.
- 답은 `Cache-Control: max-age=300`이라 최소 버전을 올려도 5분까지 늦을 수 있다(deployment.md).

## 완료 기준

- [x] 시험을 썼다(실행은 보류): `AppVersionTests`(자리마다 숫자로 견줌, 읽을 수 없으면 막지 않음), `AppModelVersionTests`(무엇을 보이든 막음, 늦게 끝난 시작·로그인도 못 벗어남, 최신 앱은 통과), `AccountAPITests`(GET 주소, 쓸 수 없는 답, 오프라인)
- [x] `build-for-testing` 통과(컴파일만)
- [ ] 시뮬레이터 실행 보류: `.claude/pending-simulator-checks.md`에 적었다

## 대화 기록

> **사용자**(2027-01-02): 멈추지말고 계속진행해 알아서 네이티브 앱 연동을 마무리해라

## 작업 로그

- 2027-01-02: 최소 버전 확인을 만들었다. 컴파일만 확인했다.
