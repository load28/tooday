# T420 — Android의 0단계 물음을 시제품으로 잰다

- 상태: 완료
- 생성: 2027-01-01
- 완료: 2027-01-01

## 배경

[native-app-architecture.md](../native-app-architecture.md)의 0단계와 [native-bridge-design.md](../native-bridge-design.md) 10절은 문서만으로 답할 수 없는 물음을 모아 두었다.
답에 따라 세션과 뒤로 가기의 설계가 바뀌므로 구현 전에 잰다. iOS는 T415가 잰다.

## 작업 내용

버릴 시제품(Kotlin, WebView 하나와 숨은 WebView)을 레포 밖에 만들어 쟀다. 시제품과 측정 서버는 커밋하지 않는다.

**모두 에뮬레이터에서 쟀다. 실기기에서 잰 것은 없다.**

| 조건 | 값 |
| --- | --- |
| 기기 | API 36 에뮬레이터(google_apis, arm64), 제스처 내비게이션 |
| WebView | 133.0.6943.137 |
| 라이브러리 | `androidx.webkit` 1.14.0, `androidx.activity` 1.10.1, targetSdk 36 |
| 가짜 서버 | `app.lvh.me`와 `api.lvh.me`의 HTTPS. 자체 CA는 시제품의 network security config에만 넣었다. 문서의 CSP는 `security-headers.ts`와 같은 지시어다 |
| 진짜 웹 | 웹 프로덕션 빌드(Node)와 BFF(개발 모드, 버리는 PostgreSQL). 라우터와 연결 시간에만 썼다 |
| 망 | 맥 안의 로컬 서버. 실제 망의 지연은 없다 |

### 먼저 잰 셋

| 물음 | 답 | 잰 것 |
| --- | --- | --- |
| A. `app.`에서 `api.`의 `__Host-` 쿠키가 저장되고 실리는가 | **된다** | `acceptThirdPartyCookies`는 `false`였다. fetch로 받은 쿠키가 다음 GET과 POST에 실렸고 `document.cookie`에는 없었다. 대조로 다른 사이트의 `SameSite=None` 쿠키는 실리지 않았다 |
| B. 숨은 WebView가 받은 쿠키를 본 WebView가 바로 쓰는가 | **쓴다** | `onPageFinished` 직후의 fetch에 새 쿠키가 실렸다(5/5). 표 요청은 7~9ms |
| C. `X-Web-Ticket`이 서버까지 가는가 | **간다** | `Origin`은 없고 `Sec-Fetch-Site: none`이다. 앞 웹 세션의 쿠키도 함께 실린다. `X-Requested-With`에 앱의 패키지 이름이 붙는다 |

C의 리다이렉트:

| 302가 가리킨 곳 | 표 헤더 |
| --- | --- |
| 같은 출처(`api.`) | 따라간다 |
| 같은 사이트의 다른 출처(`app.`) | **따라간다** |
| 다른 사이트 | 따라가지 않는다 |
| `app.`이고 `shouldOverrideUrlLoading`이 `true`를 돌려줌 | 요청이 나가지 않는다 |

- 빈 401도 `onPageFinished`로 끝난다. 상태 코드는 그 앞에 온 `onReceivedHttpError`에 있다. 401 뒤에 앞 쿠키는 그대로였다.
- 막은 리다이렉트도 `onPageFinished`로 끝나고 오류 콜백이 없다. 이때 주소는 가지 않은 목적지다.
- 302가 `api.`의 `/auth/web-session`을 가리키고 앱이 막으면 콜백은 `shouldOverrideUrlLoading`과 `onPageFinished(/auth/web-session)`뿐이다. 서버에는 앞의 요청만 왔다(#436의 리뷰가 2회 쟀다). 그래서 성공은 `shouldOverrideUrlLoading`과 주 프레임의 두 오류 콜백이 한 번도 불리지 않은 `onPageFinished`다.
- 표 교환이 성공한 뒤 숨은 WebView가 `api.`에 `/favicon.ico`를 한 번 요청한다(리뷰가 쟀다). 서버 로그에서 이 요청에는 쿠키가 실렸고 표 헤더는 없었다.

### 쿠키가 디스크에 남는가

쿠키를 받은 직후 앱이 자신에게 SIGKILL을 보냈다.

| 쿠키를 받은 길 | `flush()` 없이 죽임 | `flush()` 뒤 죽임 | `flush()`에 걸린 시간 |
| --- | --- | --- | --- |
| 표(숨은 WebView) | 0/5 남음 | 5/5 남음 | 6~35ms |
| 갱신(fetch 뒤 `cookies.changed`) | 0/5 남음 | 5/5 남음 | 7~48ms |

- 부르지 않으면 쿠키 파일은 30.1초 뒤에 바뀌었다(1회).
- 홈으로 나간 지 2초 뒤에 끄면 옛 쿠키만 남았다(1회). 나가는 것만으로는 적히지 않으므로 `onStop`의 `flush()`가 필요하다.
- 따로 잰 `flush()` 10회는 4~25ms였다.

### 브리지

| 물음 | 답 |
| --- | --- |
| `addWebMessageListener`가 웹의 CSP 아래에서 도는가 | 돈다. nonce 없는 인라인 스크립트가 막히는 문서에서 `window.tooday`로 보내기와 답 받기가 됐다(왕복 20회, 실패 없음) |
| `JavaScriptReplyProxy`로 답하기 | 된다. 왕복 0.6~2.3ms, 20번 가운데 한 번 10.3ms |
| 요청 없이 앱이 먼저 보내기 | `initialize` 때 받은 것으로 된다 |
| 다시 읽은 뒤 앞 문서의 것으로 보내기 | 예외 없이 버려진다. 새 문서는 받지 않았다 |
| 프레임 | 같은 출처의 iframe에도 `window.tooday`가 있고 `isMainFrame`은 `false`다. 다른 출처의 iframe에는 없다 |

### 뒤로 가기 — 설계를 바꾼다

| 이동한 방법 | `doUpdateVisitedHistory` | `canGoBack()` | `goBack()` |
| --- | --- | --- | --- |
| WebView 안의 탭을 실제로 누름(진짜 웹) | 불린다 | `true` | 앞 화면으로 간다 |
| 스크립트로 탭을 누름(진짜 웹) | 불린다 | **`false`** | **움직이지 않는다** |
| 앱이 보낸 메시지로 `pushState`(가짜 서버) | 불린다 | **`false`** | **움직이지 않는다** |
| 위에 이어 화면을 쓸어 내림 | 불리지 않는다 | `false` | |
| 위에 이어 화면을 누름 | **불리지 않는다** | `true` | |

- `canGoBackOrForward(-1)`과 `goBackOrForward(-1)`도 같았다.
- 까닭은 Chromium의 [history manipulation intervention](https://chromium.googlesource.com/chromium/src/+/133.0.6943.137/docs/history_manipulation_intervention.md)이다. 사용자가 누르지 않은 문서가 기록을 더하면 그 기록을 건너뛸 것으로 표시하고, 모두 그러면 `CanGoBack()`이 `false`다. 나중에 누르면 표시가 풀린다. `history.back()`에는 적용하지 않는다. 잰 것과 맞는다.
- 표는 경우마다 한 번씩 쟀고, #436의 리뷰가 앱 메시지, 눌러서 옮김, 나중에 누름을 가짜 서버로 2회 다시 재서 같은 값을 얻었다.
- 네이티브 탭바와 `path.opened`의 이동은 사용자가 WebView를 누르지 않은 이동이다. 그대로 두면 탭을 옮긴 뒤의 뒤로 가기가 앱을 내린다.
- 웹의 `history.back()`은 움직였다. 진짜 웹에서 TanStack Router의 `__TSR_index`도 0 → 1 → 2 → 1로 맞았다. `router.history.canGoBack()`은 이 값이 0이 아닌지를 본다.
- 그래서 0단계 표의 "아니면"대로, 웹이 돌아갈 곳이 있는지를 `chrome.changed`에 싣고 `back.pressed`로 처리하게 두 문서를 고쳤다. 이 고친 흐름 전체를 시제품으로 돌려 보지는 않았다.
- `/`에서 `/today`로 가는 리다이렉트는 기록을 늘리지 않았고, 시트를 열 때도 늘지 않았다.
- 기록의 처음에서 뒤로 가면, 아이콘으로 켠 앱은 Activity와 WebView가 남았다. `adb`로 켠 앱은 Activity가 끝나 다음에 새로 만들어졌다. 링크나 알림으로 켠 경우는 재지 않았다.

### 수명

| 물음 | 답 |
| --- | --- |
| `visibilitychange` | 홈으로 나가기, 화면 끄기, 돌아오기에서 왔다(홈 왕복 1회, 화면 끄고 켜기 1회). 아이콘으로 켠 앱에서 뒤로 가기로 나갔다 돌아올 때도 왔다(1회). `hidden`은 `onStop` 직후다 |
| 백그라운드의 SSE | 홈으로 나간 40초 동안 끊기지 않고 1초마다 받았다. 다른 앱 둘을 연 뒤의 40초도 같았다. 그동안 프로세스는 얼지 않았다 |
| 얼었을 때의 SSE | `am freeze`로 20초 얼렸다. 돌아오자 끊김 없이 밀린 것을 모두 받았다. 오류 이벤트는 없었다 |

### 연결까지의 시간

진짜 웹의 `/today`를 로그인한 채 열고, 프로세스 시작부터 탭바 단추에 React가 붙어 앱이 메시지를 받을 때까지 쟀다. 웹에 아직 `initialize`가 없어 문서 시작에 넣은 스크립트가 대신 보냈다.

| 요청마다 더한 지연 | HTTP 캐시 | 중앙값 | 범위 |
| --- | --- | --- | --- |
| 없음 | 있음 | 1.2초 | 1.0~1.5초(5회) |
| 없음 | 비움 | 1.3초 | 1.0~1.7초(5회) |
| 200ms | 있음 | 1.7초 | 1.5~1.9초(3회) |
| 200ms | 비움 | 2.0초 | 1.9~2.3초(3회) |

앞의 0.5~0.7초는 `loadUrl`을 부르기 전이다. 디버그 빌드이고 `startUpWebView`는 쓰지 않았다. 대역폭 제한은 흉내 내지 않았다.
이 조건에서 10초의 시간 제한은 넉넉했다. 느린 기기와 망의 값은 모른다.

### 안전 영역과 키보드

CSS 픽셀로 적었다. 맨 아래에 고정한 입력 칸을 눌러 쟀다.

| 앱이 비우는가 | `env()` 위 / 아래 | 키보드가 뜬 뒤 `innerHeight` | 입력 칸 |
| --- | --- | --- | --- |
| 비운다(시스템 바, 컷아웃, `ime`) | 0 / 0 | 839 → 527 | 보인다 |
| 비우지 않는다 | 52 / 0 | 915 그대로 | **키보드에 가려진다** |

- 긴 컷아웃을 흉내 낸 화면에서도 같았다(비우지 않으면 위 48).
- 비운 뒤 inset을 WebView에 넘기든 넘기지 않든 133에서는 차이가 없었다.

### 예약 알림

| 물음 | 답 |
| --- | --- |
| 상한 | 앱 하나에 500개. 501번째에 `IllegalStateException`이 난다 |
| 화면에 남는 알림 | 60개를 띄워 60개가 모두 남았다. 더 많은 수는 재지 않았다 |
| 정확한 알람 | `canScheduleExactAlarms()`가 `false`면 `SecurityException`이 난다 |

8시간 뒤로 예약했을 때 시스템이 적은 허용 창(`dumpsys alarm`)은 `set`과 `setAndAllowWhileIdle`이 1시간, 1분으로 부탁한 `setWindow`가 10분이다.

짧게 예약했을 때 늦은 정도(각 1회):

| 방법 | 깨어 있을 때(20초 뒤) | 강제 Doze(15초 뒤) |
| --- | --- | --- |
| `set` | 15.0초 | Doze가 끝날 때까지 오지 않음 |
| `setWindow`(1분) | 15.0초 | Doze가 끝날 때까지 오지 않음 |
| `setAndAllowWhileIdle` | 15.0초 | 11.3초 |
| `setExactAndAllowWhileIdle` | 3ms | 3ms |

짧은 예약은 허용 창도 짧아, 이 표로 몇 시간 뒤 알림이 늦는 정도를 짐작할 수 없다. 그때의 한도는 위의 1시간이고, Doze에서는 더 늦을 수 있다.
권한 없이 쓸 수 있는 것 가운데 Doze에서 온 것은 `setAndAllowWhileIdle`뿐이었다.

### 재지 않은 것

| 물음 | 까닭 |
| --- | --- |
| WebView 144부터 바뀐 안전 영역 값 | 에뮬레이터의 WebView가 133이고 이 이미지에는 올릴 스토어가 없다 |
| 백그라운드 10분·1시간 뒤의 SSE | 긴 대기를 하지 않기로 했다. 망 전환과 통신사 NAT는 에뮬레이터에 없다 |
| 실제 기기의 연결 시간, 알림이 늦는 정도 | 맥의 CPU와 로컬 망이라 값을 옮길 수 없다. 제조사의 배터리 관리도 없다 |
| 시트와 네이티브 탭바의 움직임이 맞는가 | 시제품에 탭바를 만들지 않았다. 2단계에서 본다 |
| API 26의 옛 WebView | AVD가 API 36 하나다 |

## 완료 기준

- [x] 맡은 물음마다 답과 조건이 있거나, 재지 않은 까닭이 있다
- [x] 두 설계 문서의 Android 부분이 잰 값과 맞는다
- [x] 시제품, 서버, 비밀 키가 커밋에 없다

## 대화 기록

> **사용자**(2027-01-01): 자 이 지침을 이용해서 설계된 네이티브 앱 연동을 시작해보자
>
> **사용자**(2027-01-01): 안드로이드 개발 도구도 설치해줘

## 작업 로그

- 2027-01-01: 시제품과 가짜 서버로 재고, 라우터와 연결 시간은 진짜 웹과 BFF로 쟀다. 기존 개발 DB와 Redis는 쓰지 않았다. 끝난 뒤 띄운 서버와 DB, 에뮬레이터를 내렸다. AVD는 남겼다. 코드는 바꾸지 않아 타입체크와 테스트는 돌리지 않았다.
- 2027-01-01: #436의 리뷰를 받아 표 교환의 성공 조건을 고치고, 잰 횟수와 조건, `canGoBack()`이 `false`인 까닭의 Chromium 근거를 더했다.
