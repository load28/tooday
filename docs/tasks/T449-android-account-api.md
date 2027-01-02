# T449 — Android 앱이 BFF의 인증 API를 부르는 클라이언트를 둔다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2027-01-02
- 완료: 2027-01-02

## 배경

iOS의 T438과 같은 자리다. Android 앱도 네이티브로 로그인하고 앱 세션으로 WebView용 표를 받는다(`docs/native-bridge-design.md` "네이티브 화면 넷").

## 작업 내용

- `account/AccountApi.kt`: tRPC mutation을 JSON으로 `POST {BFF}/trpc/<프로시저>`에 보낸다. 모든 요청에 `X-Client: native`와 `Content-Type: application/json`을 싣는다(본문 없는 표 발급도 이 헤더가 없으면 415다).
  - `login`, `refresh`, `issueWebTicket`, `logout`. 답을 가르는 규칙은 iOS `AccountAPI`(T438, T444)와 같다.
    - 오류 코드는 도메인 코드(`data.appCode`)를 먼저, 없으면 tRPC 코드(`data.code`)를 읽는다.
    - 503은 상태와 코드를 남겨 화면이 바쁨을 보일 수 있게 한다. 그 밖의 5xx와 네트워크 오류는 `Unavailable`이다.
    - 갱신은 `Renewed`, 401은 `SignedOut`, 409 `REFRESH_SUPERSEDED`는 `Superseded`, 그 밖은 `Unavailable`이다.
    - 값은 JSON 문자열일 때만 받는다. `optString`은 숫자와 `null`을 글자로 바꿔 주므로 쓰지 않는다. 빈 토큰, 문자열이 아닌 토큰·표, 형식이 틀린 표(64자 소문자 16진수가 아님), 읽을 수 없는 본문은 `Malformed`다.
    - 오류 본문이 JSON이 아니어도(프록시의 HTML 등) 상태로 가른다.
  - 호출은 막는(blocking) 함수다. 부르는 쪽(다음 PR의 세션)이 작업 스레드에서 부른다.
- `UrlConnectionHttpClient`: `HttpURLConnection`으로 보낸다. 캐시와 리다이렉트를 쓰지 않는다. 앱은 `CookieHandler`를 두지 않아 쿠키를 저장하지 않는다. 요청 상한은 30초다.
- `BuildConfig.BFF_ORIGIN`(debug `http://localhost:3002`, release `https://api.example.com`). 읽는 곳은 다음 PR이다.
- JVM 시험에서 `org.json`을 쓰려고 `testImplementation("org.json:json")`을 더한다. 앱에서는 Android의 것을 쓴다.

## 완료 기준

- [x] `AccountApiTest` 15건(JVM): 주소·헤더·본문, 빈·숫자·`null`·참거짓 토큰, 도메인 코드 먼저·tRPC 코드, 문자열이 아닌 오류 코드, JSON이 아닌 오류 본문, 503과 그 밖의 5xx, 네트워크 오류, 갱신의 본문과 일곱 답, 표의 Bearer·본문 없음·형식 넷·문자열 아님, 읽을 수 없는 본문, 로그아웃
- [x] 변이 둘(`optString`으로 되돌리기, 오류 본문의 `catch` 빼기)이 각각 잡힌다
- [ ] 에뮬레이터 확인 보류: `UrlConnectionHttpClient`로 실제 BFF에 보내는 것은 `.claude/pending-simulator-checks.md`에 적었다

## 대화 기록

> **사용자**(2027-01-02): 멈추지말고 계속진행해 알아서 네이티브 앱 연동을 마무리해라

## 작업 로그

- 2027-01-02: 클라이언트와 JVM 시험을 만들었다. 12건 통과.
- 2027-01-02: 리뷰 반영. 문자열 값만 받고(R1), JSON이 아닌 오류 본문 시험을 더했다(S1). 15건 통과.
