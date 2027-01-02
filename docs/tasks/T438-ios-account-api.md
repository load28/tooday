# T438 — iOS 앱이 BFF의 인증 API를 부르는 클라이언트를 둔다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2027-01-02
- 완료: 2027-01-02

## 배경

iOS 앱은 네이티브로 로그인하고 앱 세션으로 WebView용 표를 받는다(`docs/native-bridge-design.md` "네이티브 화면 넷", "세션은 둘이고 서로 이어져 있다").
T436이 토큰을 둘 자리를 만들었다. 이 PR은 BFF를 부르는 층만 만든다. 갱신을 한 번에 하나만 보내고 갱신 키를 먼저 적는 흐름은 다음 PR이다.

## 작업 내용

- `Account/AccountAPI.swift`: tRPC mutation을 JSON으로 `POST {BFF}/trpc/<프로시저>`에 보낸다. 모든 요청에 `X-Client: native`를 싣는다.
  - `login`: 본문의 토큰 쌍을 돌려준다. 토큰이 없으면 `malformed`다.
  - `refresh`: 리프레시 토큰과 갱신 키를 보낸다. 답을 넷으로 가른다.

    | 답 | 때 |
    | --- | --- |
    | `renewed` | 새 토큰 쌍 |
    | `signedOut` | 401. 인증 문서대로 갱신 키를 버리고 로그아웃한다 |
    | `superseded` | 409 `REFRESH_SUPERSEDED`. 로그아웃하지 않고 가장 최근 토큰으로 조금 뒤 다시 갱신한다(T327) |
    | `unavailable` | 네트워크 오류, 5xx, 429, 그 밖의 4xx, 토큰 없는 답. 갱신 키를 남긴다 |

  - `issueWebTicket`: Bearer로 보내고 본문은 싣지 않는다. 표가 64자 소문자 16진수가 아니면 `malformed`다.
  - `logout`: Bearer와 본문의 리프레시 토큰으로 서버 세션을 폐기한다.
- `URLSessionHTTPClient`: 쿠키를 저장하지도 싣지도 않는다(`httpCookieStorage = nil`). BFF 응답의 `Set-Cookie`가 앱에 남지 않게 한다. 요청 상한은 30초다.
- 오류에는 HTTP 상태와 BFF의 오류 코드만 남긴다. 응답 본문은 싣지 않는다.
- BFF 주소 설정과 부르는 곳은 다음 PR이다.

## 완료 기준

- [x] `AccountAPITests` 19건: 요청의 주소·메서드·헤더·본문, 로그인 토큰 없음, 거절 코드, 5xx, 네트워크 오류, 갱신의 다섯 답과 토큰 없는 답, 표의 Bearer·본문 없음·형식 셋, 로그아웃, 쿠키 없는 세션
- [x] 로컬 `xcodebuild test`(Xcode 27.3, iPhone 17): 통과

## 대화 기록

> **사용자**(2027-01-02): 그리고 지금 지침 개선했으니깐 개선 다 끝나면 그 기준으로 다시 네이티브 앱연동을 모든 단계를 수행해서 마무리하자. 2회차까지만 진행하라고 하는것을 철회하고 계속 진행하자. 네이티브 앱 연동이 다 될때까지

## 작업 로그

- 2027-01-02: 클라이언트와 테스트를 만들었다. `AccountAPITests` 19건 통과.
