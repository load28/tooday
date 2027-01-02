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
  - 이메일은 앞뒤 공백을 지운다. 이메일, 비밀번호 순으로 비었는지와 길이(이메일 254자, 비밀번호 1024자, 웹처럼 UTF-16 단위)를 본다.
  - 성공하면 비밀번호 칸을 비운다. 실패하면 남긴다.
  - 문구와 고르는 규칙은 웹(`login-screen.tsx`, `auth-form-error.ts`, `ko.ts`)과 같다.

    | 답 | 문구 |
    | --- | --- |
    | `INVALID_CREDENTIALS`나 401 | 이메일 또는 비밀번호가 올바르지 않습니다. |
    | 429나 `RATE_LIMITED` | 시도가 너무 많아요. 잠시 후 다시 시도해 주세요. |
    | 503이나 `SERVER_BUSY` | 지금 요청이 몰려 있어요. 잠시 후 다시 시도해 주세요. |
    | 그 밖(네트워크 오류 포함) | 문제가 발생했습니다. 잠시 후 다시 시도해 주세요. |

  - 바쁨을 가리려고 `AccountAPI`는 503을 `unavailable`로 바꾸지 않고 상태와 코드를 그대로 둔다. 갱신(`refresh`)에서는 그대로 `unavailable`이다.
  - 앱의 최소 iOS가 16.4라 `ObservableObject`를 쓴다.
- `Account/LoginView.swift`: 이메일·비밀번호 칸과 로그인 버튼. 제출 중에는 버튼을 막는다.
- 앱을 켤 때 로그인 화면과 웹을 고르는 흐름은 다음 PR이다. 가입 화면도 다음 PR이다.

## 완료 기준

- [x] `LoginModelTests`: 공백 지우기·비밀번호 비우기, 둘 다 빈 때 이메일 먼저, 비밀번호, 길이 초과 둘과 한계값, 실패 뒤 성공이면 문구 지우기, 실패 문구 열, 문구가 서로 다름
- [x] `AccountAPITests`: 503은 상태와 `SERVER_BUSY`를 남기고, 갱신에서는 `unavailable`
- [x] `ConfiguredOriginTests`: Debug 번들에서 두 주소를 읽는다
- [x] `build-for-testing` 통과(컴파일)
- [ ] 시뮬레이터 확인 보류: 사용자 지시로 실행하지 않았다. `.claude/pending-simulator-checks.md`에 적었다

## 대화 기록

> **사용자**(2027-01-02): 지금 시뮬레이션 돌려서 확인하는것은 모두 스킵하자 로컬에서 하던거 왜냐하면 컴퓨터가 느려짐 그래서 그건 임시적으로 멈추고 다시 시작하라면 이전까지 작업했던 내용을 한번에 시뮬레이션 돌려서 확인해

> **사용자**(2027-01-02): 멈추지말고 계속진행해 알아서 네이티브 앱 연동을 마무리해라

## 작업 로그

- 2027-01-02: 주소 설정과 로그인 화면을 만들었다. 컴파일만 확인했다.
- 2027-01-02: 리뷰 반영. 실패 문구와 고르는 규칙을 웹과 맞추고 503을 바쁨으로 가렸다(R1). 둘 다 빈 때의 순서(S1), 실패 뒤 성공(S2), 길이 검사(S3)를 더했다. 컴파일만 확인했다.
