# T421 — 웹이 앱 안에서 도는지 아는 방법을 정한다

- 상태: 완료
- 생성: 2027-01-01
- 완료: 2027-01-01

## 배경

[T413](T413-native-to-web-session.md)의 설계는 "앱 안인지"를 탭바와 같은 User-Agent 표시(`TooDayTabs/1`)로 안다고 적었다.
그 표시는 2단계(네이티브 탭바)에서 붙는데, 웹은 1단계부터 앱 안에서 `/login` 대신 `session.renew`를 불러야 한다.
1단계 앱에 표시를 그대로 붙이면 웹 탭바가 사라진다. 그래서 판단 근거를 다시 본다.

서버는 `/login`으로 보내는 판단을 하지 않는다. 그래서 서버가 "앱 안"을 알아야 하는 곳은 없다.

- `_app`과 `/`는 `ssr: isUserKnownToServer`다(`apps/web/src/routes/_app/route.tsx:7`, `apps/web/src/routes/index.tsx:7`).
  서버가 사용자를 못 찾으면 `beforeLoad`는 하이드레이션 중 브라우저에서 돈다([Selective SSR](https://tanstack.com/start/latest/docs/framework/react/guide/selective-ssr)).
- 그래서 `redirect({ to: '/login' })`(`_app/route.tsx:12`, `index.tsx:11`)는 언제나 브라우저에서 일어난다. 인증 문서의 T292 표(`docs/authentication-architecture.md:269`)와 맞다.
- 운영에서는 쿠키가 `api.`의 `__Host-` 쿠키라 SSR이 BFF에 묻지 않는다(`apps/web/src/app/ssr-headers.ts:25-31`).
- 나머지 출구도 브라우저에서만 돈다. `leaveForLogin`(`apps/web/src/router.tsx:116-118`), SSE의 세션 상실(`router.tsx:70`), `signedOut`(`router.tsx:104`).
- 문서 응답은 `Cache-Control: no-store`다(`apps/web/src/app/security-headers.ts:28`, `apps/web/src/start.ts:14-16`). 표시가 달라도 공유 캐시에 섞이지 않는다(RFC 9111 5.2.2.5).
- `apps`와 `packages`에서 User-Agent를 읽는 코드는 테스트 하나(`apps/web/src/app/ssr-headers.test.ts`)뿐이다.

## 작업 내용

문서만 고친다. 코드는 바꾸지 않는다.

- **앱 안인가 = 셸 연결.** 전송 계층(iOS `window.webkit.messageHandlers.tooday`, Android `window.tooday`)이 있는지와
  `initialize`의 답(`capabilities`의 `session.renew`)으로 브라우저에서만 판단한다. 전송 계층이 없으면 곧 "능력 없음"이다.
  전송 계층은 있는데 답을 못 받으면 "알 수 없음"으로 보고 다시 시도 화면을 보인다. `/login`으로 가지 않는다(T065, T292와 같은 원칙).
- **`initialize`를 클라이언트 코드가 뜨자마자 보낸다.** `initialized`는 지금처럼 하이드레이션 뒤에 보낸다. `_app`의 `beforeLoad`가 연결을 기다린다.
- **세션을 다시 잇는 자리를 `router.tsx`에 하나 둔다.** 갱신이 401일 때, `_app`과 `/`의 `beforeLoad`에서 사용자가 없을 때,
  세션 상실과 로그아웃 뒤의 이동이 부른다. 쿠키가 없으면 `getCurrentUser`가 401이 아니라 "없음"이라 `refresh-session.ts`만으로는 모자라다.
- **`TooDayTabs/<n>`은 "앱이 탭바를 그린다"는 뜻만 둔다.** 2단계부터의 앱만 붙이고, 세션·인증·권한에 쓰지 않으며 BFF는 읽지 않는다.
- **옛 Android WebView(`WEB_MESSAGE_LISTENER` 없음)에서는 웹을 열지 않는다.** 브리지 없이 열면 웹 세션이 끝났을 때
  WebView의 웹 `/login`에 비밀번호를 넣게 되고, 그 세션은 앱 세션에 딸리지 않는다(`docs/native-bridge-design.md`의 "웹 세션은 늘 같은 계정이다").
- `docs/native-app-architecture.md`의 0단계 표에 잴 것 다섯을 더한다.

### 기각한 대안

| 대안 | 기각한 까닭 |
| --- | --- |
| User-Agent에 "앱 안" 표시를 따로 붙인다 | 서버 시점에 답을 안다는 것이 유일한 장점인데, 서버는 `/login` 판단을 하지 않아 쓸 곳이 없다. 누구나 꾸밀 수 있어 인증 판단에 쓰고 싶어지는 값을 하나 더 만든다. `capabilities`와 같은 사실을 두 곳에서 말한다. 브리지가 없으면 표시가 있어도 `session.renew`를 부를 수 없다 |
| 첫 문서 요청에 헤더를 붙인다 | `loadUrl(url, headers)`는 그 요청 하나에만 붙는다. 다시 읽기와 문서 이동에는 빠진다 |
| 앱이 쿠키를 심는다 | 앱을 업데이트하거나 지운 뒤에도 남을 수 있다. iOS는 심기가 비동기라 첫 load보다 먼저 끝나야 한다. UA 표시보다 나은 점이 없다 |
| 주소(`?app=1`, 앱 전용 경로)로 가른다 | 링크 이동에서 빠진다. 결정 5에서 앱 전용 웹 주소를 이미 기각했다 |

## 완료 기준

- [x] `docs/native-bridge-design.md`와 `docs/native-app-architecture.md`가 앱 안 판단을 전송 계층과 `initialize`의 답으로 적는다.
- [x] 0단계 표에 잴 것 다섯이 있다.
- [x] 근거로 든 코드 위치가 main과 맞는다.

## 대화 기록

> **사용자**: 최종적으로 네이티브 앱을 연동을 모두 마무리 하도록 회차를 더 진행해서 네이티브 앱 연동까지 진행해라
>
> **사용자**: 앱 안인지 판단: 웹은 앱과 연결됐을 때 앱이 알려 주는 기능 목록으로 판단합니다. 이렇게 하는게 맞는지 다시한번 검토해서 별도의 진행해라

## 작업 로그

- 2027-01-01: 두 설계 문서를 고치고 0단계 표에 잴 것 다섯을 더했다. 배경의 `path:line`을 main에서 직접 열어 확인했다. 문서만 바꿔 biome 검사만 돌렸다.
- 2027-01-01: 리뷰 지적(R1, R2, S1~S6)을 반영했다. 0단계 표의 대안이 1단계 완료 기준과 맞게 고치고, 남은 딥링크 `/login` 경우를 3단계 일로 적었다.
