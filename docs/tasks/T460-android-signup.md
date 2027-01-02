# T460 — Android 앱에 네이티브 회원가입 화면을 둔다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2027-01-02
- 완료: 2027-01-02

## 배경

iOS의 T459와 같은 자리다. 설계의 "네이티브 화면 넷" 중 가입이 없어 계정이 없는 사람은 Android 앱을 쓸 수 없다.

## 작업 내용

- `AccountApi.signUp`·`AccountSession.signUp`: `auth.signup`에 이름·이메일·비밀번호·가입 키를 보내고 받은 토큰을 로그인처럼 적는다.
- `account/SignUpForm.kt`: 입력 검사, 가입 키, 실패 문구. 규칙과 문구는 웹(`signup-screen.tsx`, `submit-once.ts`, `ko.ts`)과 iOS `SignUpModel`(T459)과 같다.
  - 이름·이메일 앞뒤 공백을 지운다. 이름 1~50자, 이메일 형식·254자, 비밀번호 8~128자(UTF-16 단위). 이메일 식은 웹(valibot `v.email()`)과 같고, `\w`는 `[A-Za-z0-9_]`로 풀어 적는다.
  - 가입 키는 웹처럼 내용마다 둔다. 같은 내용이면 다시 쓰고(A → B → A도), 끝난 그 요청의 내용이 성공하거나 `EMAIL_TAKEN`이면 그 키만 버린다. 검사 결과는 `Ready`(요청)와 `Problem`(문구) 둘 중 하나다.
- `account/SignUpView.kt`와 화면 전환: 로그인 화면의 "가입하기"와 가입 화면의 "로그인"이나 시스템 뒤로 가기로 오간다. 가입하면 표를 받아 웹을 연다. 문구 칸은 TalkBack이 읽는다. 비밀번호 칸은 새 비밀번호 자동 완성 힌트(`newPassword`)를 단다.
- `AccountSession`: 로그인과 가입이 받은 토큰을 한 함수(`adopt`)로 적는다. 갱신 중에 가입해도 옛 갱신이 새 계정 토큰을 덮지 않는다.

## 완료 기준

- [x] `SignUpFormTest` 8건(JVM, 웹과 같은 이메일 식, 한계값 통과, 내용마다 키, 끝난 요청의 키만 버림 포함), `AccountSessionTest`(갱신 중 가입), `AccountApiTest`(가입 요청), `AccountSessionTest`(가입 뒤 토큰), `AppModelTest`(화면 오가기, 맞는 화면에서만)
- [x] JVM 시험 140건, `compileDebugAndroidTestKotlin`, `lintDebug`, `assembleDebug` 통과
- [ ] 에뮬레이터 확인 보류: `.claude/pending-simulator-checks.md`에 적었다

## 대화 기록

> **사용자**(2027-01-02): 멈추지말고 계속진행해 알아서 네이티브 앱 연동을 마무리해라

## 작업 로그

- 2027-01-02: 가입 화면을 만들었다. JVM 136건과 빌드 통과.
- 2027-01-02: iOS T459 리뷰에서 나온 것(이메일 식을 웹과 같게, 한계값, 내용마다 키)을 미리 반영했다.
- 2027-01-02: 리뷰 반영. 갱신 중 가입(S1), 끝난 요청의 키만 버리기(S2), 뒤로 가기(S3), 새 비밀번호 힌트(S4), 검사 결과를 봉인 클래스로(S5). 140건 통과, 변이 둘이 잡혔다.
