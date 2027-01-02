# T436 — iOS 앱이 토큰을 Keychain에 두고 다시 깐 뒤에는 지운다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2027-01-02
- 완료: 2027-01-02

## 배경

iOS 앱은 네이티브로 로그인해 앱 세션의 토큰을 갖는다(`docs/native-bridge-design.md` "앱이 토큰을 지키는 법").
로그인 API 클라이언트(다음 PR)보다 먼저 토큰을 둘 자리를 만든다.

## 작업 내용

- `Account/SecureStore.swift`: 저장소 프로토콜과 Keychain 구현. 일반 암호 항목을 `AfterFirstUnlockThisDeviceOnly`로 둔다. 백그라운드에서 읽을 수 있고 다른 기기로 옮겨 가지 않는다. 쓰기는 고치고, 없으면 더한다.
- `Account/TokenVault.swift`: 앱 토큰(액세스, 리프레시)과 갱신 키를 읽고 쓰고 지운다.
  - 갱신 키는 인증 문서의 규칙대로 갱신을 보내기 전에 적고, 답을 받으면 버린다. 부르는 쪽은 다음 PR이다.
  - 읽을 수 없는 토큰은 없는 것으로 본다. 다시 로그인하게 된다.
  - `forgetIfFreshInstall()`: `UserDefaults`에 표시가 없으면 처음 켠 것으로 보고 Keychain을 비운 뒤 표시를 적는다. 앱을 지워도 Keychain은 남을 수 있기 때문이다(T415).

- 로컬 테스트 막힘을 풀었다(사용자 요청). `native/ios/scripts/test-local.sh`가 `build-for-testing`으로 만든 번들을 시뮬레이터 앱에 넣어 돌리고, 결과 줄로 성공·실패를 종료 코드로 돌려준다.
- Keychain 테스트는 서명이 없으면 `-34018`로 실패한다. 로컬 스크립트와 `native.yml`이 `CODE_SIGNING_ALLOWED=NO` 대신 로컬 서명(`CODE_SIGN_IDENTITY=-`)으로 빌드한다.

## 완료 기준

- [x] `TokenVaultTests` 7개: 읽기·쓰기, 없음, 읽을 수 없음, 갱신 키, 지우기, 다시 깐 뒤 지우기, 다음 실행에는 남기기
- [x] `KeychainStoreTests`: 실제 Keychain에 쓰고 덮어쓰고 읽고 지운다
- [x] 로컬 `native/ios/scripts/test-local.sh`: 테스트 44개 통과(Xcode 26.6, iOS 26.5 시뮬레이터). 테스트 하나를 틀리게 바꾸면 종료 코드 1
- [ ] `xcodebuild test`: CI(`native.yml` 수동 실행). 첫 실행은 GitHub macOS 러너 부족으로 시작 전에 취소됐다

## 대화 기록

> **사용자**(2027-01-02): ios 시험하는데 로컬에 막힌부분 해결하자 내가 할일있으면 말해

> **사용자**(2027-01-02): 그리고 지금 지침 개선했으니깐 개선 다 끝나면 그 기준으로 다시 네이티브 앱연동을 모든 단계를 수행해서 마무리하자. 2회차까지만 진행하라고 하는것을 철회하고 계속 진행하자. 네이티브 앱 연동이 다 될때까지

## 작업 로그

- 2027-01-02: 저장소와 금고를 만들었다. 로컬의 `xcodebuild test`는 T419와 같은 까닭(macOS 27.2가 `DTServiceHub`를 거부)으로 돌지 않아 CI로 확인한다.
- 2027-01-02: 로컬 테스트 스크립트를 만들고 서명을 바꿨다. 서명 없이는 Keychain 테스트만 `-34018`로 실패했고, 로컬 서명으로 44개가 모두 통과했다.
