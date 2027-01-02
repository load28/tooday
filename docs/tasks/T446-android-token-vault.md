# T446 — Android 앱이 토큰을 Keystore 키로 암호화해 둔다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2027-01-02
- 완료: 2027-01-02

## 배경

설계(`docs/native-bridge-design.md` "앱이 토큰을 지키는 법")는 Android 앱이 토큰을 Keystore의 키로 암호화해 앱 저장소에 두고 백업에서 빼게 한다. `EncryptedSharedPreferences`는 사용 중단돼 쓰지 않는다.
iOS의 T436과 같은 자리다.

## 작업 내용

- `account/TokenVault.kt`: 앱 토큰(액세스, 리프레시)과 갱신 키를 파일 하나씩에 암호문으로 둔다.
  - 암호화는 `SecretCipher`에 맡긴다. 시험은 가짜 암호로 JVM에서 돈다.
  - 쓰기는 임시 파일에 쓴 뒤 이름을 바꿔, 중간에 죽어도 반쯤 쓴 파일이 남지 않는다.
  - 풀 수 없는 파일(키를 잃었거나 바뀐 파일)은 지우고 없는 것으로 본다. 다시 로그인하게 된다.
  - 토큰 안에 줄바꿈이 있으면 받지 않는다. 기록은 `v1`, 액세스, 리프레시를 줄로 나눈다.
  - 읽기와 쓰기는 한 잠금으로 차례로 한다.
- `account/KeystoreCipher.kt`: `AndroidKeyStore`의 AES-256-GCM 키(`tooday.account`)로 암호화한다. 암호문 앞에 12바이트 IV를 붙인다. 키는 기기 밖으로 나가지 않는다.
- 앱은 이미 `allowBackup="false"`다. 저장 위치(`noBackupFilesDir`)와 부르는 곳은 다음 PR이다.
- iOS와 달리 다시 깔면 앱 저장소가 지워지므로 처음 켠 표시는 두지 않는다.

## 완료 기준

- [x] `TokenVaultTest` 9건(JVM): 읽기·쓰기, 없음, 평문이 파일에 없음, 풀 수 없으면 지우고 없음, 깨진 기록, 줄바꿈 거절, 갱신 키, 덮어쓰기, 지우기
- [x] `compileDebugUnitTestKotlin`, `compileDebugAndroidTestKotlin` 통과
- [ ] 에뮬레이터 확인 보류: `KeystoreCipherTest`(매번 다른 IV, 바뀐 암호문 거절)는 사용자 지시로 돌리지 않았다. `.claude/pending-simulator-checks.md`에 적었다

## 대화 기록

> **사용자**(2027-01-02): 멈추지말고 계속진행해 알아서 네이티브 앱 연동을 마무리해라

> **사용자**(2027-01-02): 지금 시뮬레이션 돌려서 확인하는것은 모두 스킵하자 로컬에서 하던거 왜냐하면 컴퓨터가 느려짐 그래서 그건 임시적으로 멈추고 다시 시작하라면 이전까지 작업했던 내용을 한번에 시뮬레이션 돌려서 확인해

## 작업 로그

- 2027-01-02: 금고와 Keystore 암호를 만들었다. JVM 시험 9건 통과. 에뮬레이터 시험은 보류했다.
