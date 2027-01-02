# T444 — iOS 앱에 BFF 주소 설정과 네이티브 로그인 화면을 둔다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2027-01-02
- 완료: 2027-01-02

## 배경

설계(`docs/native-bridge-design.md` "네이티브 화면 넷")는 로그인을 네이티브 화면에서 한다. 비밀번호는 네이티브에서만 넣는다.
앱이 BFF를 부르려면 주소가 필요하다(T438의 다음 PR 조건: `https`만, Debug에서만 로컬 주소).

## 작업 내용

- `Config/*.xcconfig`·`*.plist`: `BFF_ORIGIN`(Debug `http://localhost:3002`, Release `https://api.example.com`)과 `BffOrigin` 키.
  - 읽는 규칙은 `WEB_ORIGIN`과 같은 `WebOrigin(configuration:)`이다. `https`만 되고 Debug에서만 `http://localhost`가 된다.
  - `configuredOrigin(key:in:)`으로 둘을 같은 함수로 읽는다.
- `Account/LoginModel.swift`: 입력과 제출을 맡는다.
  - 이메일은 앞뒤 공백을 지운다. 비어 있으면 이메일, 비밀번호 순으로 묻는다.
  - 성공하면 비밀번호 칸을 비운다. 실패하면 남긴다.
  - 문구는 웹(`apps/web/src/shared/i18n/ko.ts`의 `auth`)과 같다. 401·400은 "이메일 또는 비밀번호가 올바르지 않습니다.", 429나 `RATE_LIMITED`는 한도 문구, 그 밖은 연결 문구다.
  - 앱의 최소 iOS가 16.4라 `ObservableObject`를 쓴다.
- `Account/LoginView.swift`: 이메일·비밀번호 칸과 로그인 버튼. 제출 중에는 버튼을 막는다.
- 앱을 켤 때 로그인 화면과 웹을 고르는 흐름은 다음 PR이다. 가입 화면도 다음 PR이다.

## 완료 기준

- [x] `LoginModelTests`: 공백 지우기·비밀번호 비우기, 이메일·비밀번호 먼저 묻기, 실패 문구 여섯, 문구가 서로 다름
- [x] `ConfiguredOriginTests`: Debug 번들에서 두 주소를 읽는다
- [x] `build-for-testing` 통과(컴파일)
- [ ] 시뮬레이터 확인 보류: 사용자 지시로 실행하지 않았다. `.claude/pending-simulator-checks.md`에 적었다

## 대화 기록

> **사용자**(2027-01-02): 멈추지말고 계속진행해 알아서 네이티브 앱 연동을 마무리해라

## 작업 로그

- 2027-01-02: 주소 설정과 로그인 화면을 만들었다. 컴파일만 확인했다.
