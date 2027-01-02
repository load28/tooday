# T457 — 웹이 쿠키가 바뀌면 앱에 cookies.changed를 알린다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2027-01-02
- 완료: 2027-01-02

## 배경

설계(`docs/native-bridge-design.md` 3절 이벤트, `docs/native-app-architecture.md`)는 웹이 갱신·로그아웃을 마치면 앱에 `cookies.changed`를 알리게 한다. Android는 WebView 쿠키를 곧바로 디스크에 적지 않아, 앱이 죽으면 새 쿠키를 잃을 수 있다. 앱은 이 알림을 받으면 `CookieManager.flush()`를 부른다(다음 PR).
계약(`webToNativeEvents`)에는 이미 있지만 웹이 보내지 않는다.

## 작업 내용

- `app/session-cookies.ts`: `onCookiesChanged(listener)`와 `announceCookiesChanged()`. 듣는 쪽 하나가 던져도 다른 쪽은 듣는다.
  - 쿠키를 새로 받은 때(`markCookiesRenewed`: 로그인, 가입, 비밀번호 변경, 갱신)에 알린다.
  - 쿠키를 지운 요청(로그아웃, 모든 기기에서 로그아웃, 계정 삭제)이 성공한 때에도 알린다(`bff-fetch.ts`).
- `native-bridge/connection.ts`: 앱과 이어진 때(`kind: 'app'`)에만 듣기를 시작하고 브리지로 `cookies.changed`를 보낸다. 브라우저·서버·이어지지 못한 경우는 듣지 않아 듣는 쪽이 쌓이지 않는다. 이어지기 전에 바뀐 쿠키는 보내지 않는다(설계 3절: 동작 이벤트는 쌓아 두었다 보내지 않는다. Android는 `onStop`에서도 적는다). 이벤트라 답을 기다리지 않는다.

## 완료 기준

- [x] `session-cookies.test.ts`: 로그인·가입·비밀번호 변경·로그아웃 셋·갱신이 성공하면 알림, 실패한 로그아웃은 알리지 않음, 그만 듣기와 오류 격리
- [x] `connection.test.ts`: 이어진 뒤에만 `{ jsonrpc, method: 'cookies.changed', params: {} }`를 보내고, 이어지지 못하면 보내지 않는다. `router.test.ts`: 라우터가 연 연결로 보낸다
- [x] 변이 둘(앱에 보내기 빼기, 지운 요청의 알림 빼기)이 각각 잡힌다
- [x] `bun run typecheck`, biome, lint:deps, 웹 시험 전체(89파일 1244개)

## 대화 기록

> **사용자**(2027-01-02): 멈추지말고 계속진행해 알아서 네이티브 앱 연동을 마무리해라

## 작업 로그

- 2027-01-02: 알림을 만들었다. 웹 시험 1242개 통과.
- 2027-01-02: 리뷰 반영. 듣기를 앱과 이어진 때로 옮겨 서버·브라우저에서 쌓이지 않게 했다(S1). 시험 둘을 하나로 합쳤다(S2).
