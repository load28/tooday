# T425 — Android 앱의 껍데기를 웹 출처만 여는 WebView로 만든다

- 상태: 완료
- 생성: 2027-01-01
- 완료: 2027-01-02

## 배경

[native-app-architecture.md](../native-app-architecture.md) 결정 1은 Activity 하나와 WebView 하나, 최소 API 26, 대상 API 36, `configChanges`를 요구한다.
[여는 주소](../native-app-architecture.md#여는-주소), [옛 WebView 막기](../native-app-architecture.md#보내고-받는-길), [안전 영역](../native-app-architecture.md#안전-영역)도 Android 쪽 코드가 있어야 한다.
iOS는 T419가 만들었고 `native/android`는 없었다. 뒤의 Android 작업(브리지, 렌더러 종료 복구, 계정 클라이언트)이 모두 이 껍데기에 기댄다.

## 작업 내용

- `native/android`: Gradle Wrapper 8.14.3과 모듈 하나(`app`). 패키지는 iOS와 같은 자리 표시 `com.example.tooday`다. 버전은 `0.1.0`이다.
  - 버전은 `gradle/libs.versions.toml`에 정확한 값으로만 둔다. T420 시제품이 받아 둔 AGP 8.13.2, Kotlin 2.2.21, `androidx.webkit` 1.14.0, `androidx.activity` 1.10.1, `androidx.core` 1.16.0을 쓴다.
    테스트는 junit 4.13.2, `androidx.test` core·runner 1.7.0, `androidx.test.ext:junit` 1.3.0이다.
  - `failOnNonReproducibleResolution()`이 동적 버전을 막는다. `gradle.properties`가 SDK 자동 설치와 JDK 자동 받기를 끈다.
  - Wrapper는 이 Mac의 Gradle 8.14로 만들고 `./gradlew wrapper`를 한 번 더 돌려 jar를 8.14.3의 것으로 맞췄다.
    배포판 sha256 `bd7110…3531`은 gradle.org의 값과, 받은 zip을 직접 잰 값이 같았다. jar의 sha256도 gradle.org의 `gradle-8.14.3-wrapper.jar.sha256`과 같았다.
- `links/WebOrigin.kt`: `java.net.URI`로 스킴, 호스트, 포트를 읽는다. 설정은 userinfo, 경로, 쿼리, fragment가 있으면 거절하고, `http`는 `allowLocalhost`가 참이고 호스트가 `localhost`일 때만 받는다.
- `links/LinkPolicy.kt`: `decide(url, isMainFrame)`. 규칙은 iOS와 같다. 같은 출처는 열고, 메인 프레임의 다른 `https`는 밖으로 열고, 나머지는 막는다.
- `webshell/WebShell.kt`: WebView와 설정과 `shouldOverrideUrlLoading`을 가진다. JS와 DOM storage를 켜고, file·content 접근을 끄고, mixed content를 막고, 여러 창을 끈다.
- `webshell/ShellGate.kt`: WebView 패키지가 없거나 `WEB_MESSAGE_LISTENER`가 없으면 업데이트 화면이다. 판별은 인자로 받는다.
- `MainActivity.kt`: `enableEdgeToEdge()`, 시스템 바·컷아웃·키보드를 padding으로 비우고 `CONSUMED`를 돌려주는 감싼 뷰, 밖으로 열기(`ACTION_VIEW`, `CATEGORY_BROWSABLE`).
  `WEB_ORIGIN`이 틀리면 시작할 때 멈춘다.
- 매니페스트: `configChanges`(회전, 크기, 키보드, 내비게이션, uiMode), 인터넷 권한, `allowBackup=false`. debug 소스셋에만 `localhost` 평문을 허용하는 network security config를 둔다.
- `.github/workflows/native-android.yml`: `ubuntu-24.04`에서 단위 job(`testDebugUnitTest lintDebug assembleDebug assembleRelease`)과 에뮬레이터 job(API 36, x86_64, google_apis)을 돌린다.
  액션은 모두 커밋 SHA로 고정했다. `setup-gradle`은 Wrapper jar를 검사하고([문서](https://github.com/gradle/actions/blob/v6.5.0/docs/setup-gradle.md#gradle-wrapper-validation)),
  캐시는 MIT인 `cache-provider: basic`을 쓴다. 기본값(`enhanced`)은 독점 라이브러리이고 비공개 저장소에서는 미리보기다([문서](https://github.com/gradle/actions/blob/v6.5.0/docs/setup-gradle.md)).
- `.github/dependabot.yml`: `gradle`, `/native/android`, minor와 patch를 묶는다. GitHub Docs의 [Gradle 절](https://docs.github.com/en/code-security/dependabot/ecosystems-supported-by-dependabot/supported-ecosystems-and-repositories#gradle)에
  따르면 Dependabot은 `gradle/libs.versions.toml`을 Gradle을 돌리지 않고 고치고, Wrapper는 Gradle을 돌려 `gradle-wrapper.properties`, `gradlew`, `gradlew.bat`, `gradle-wrapper.jar`를 고친다.
  같은 절은 `verification-metadata.xml`을 말하지 않는다. 그래서 검증 메타데이터와 잠금 파일은 넣지 않았다.
- `scripts/ci/check-pr-workflow-keys.test.ts`: 검사한 워크플로가 4개에서 5개가 된다.
- `.gitignore`: Gradle 산출물(`native/android/**/build/`, `.gradle/`, `.kotlin/`), `local.properties`, `*.jks`, `*.keystore`.

브리지, `onRenderProcessGone`, `startUpWebView`, 탭바는 넣지 않았다. 렌더러가 죽으면 지금은 앱도 끝난다.

설계와 다르게 한 곳:

| 곳 | 무엇 | 까닭 |
| --- | --- | --- |
| `WebOrigin.of(url)` | 주소는 `http`와 `https`를 모두 읽고, `http`를 막는 것은 `LinkPolicy`에 맡긴다 | 웹 출처가 아닌 `http`는 어느 출처와도 같지 않고 `https`도 아니라 결과가 iOS와 같다. 설정을 읽을 때만 `allowLocalhost`를 본다 |
| `src/debug/AndroidManifest.xml` | debug 매니페스트가 `networkSecurityConfig`를 단다 | release에 설정 파일이 없어야 release가 기본값(평문 금지)을 쓴다 |
| `ConfigurationChangeTest`의 다크 모드 시험 | 설계는 회전만 시험한다 | `uiMode`를 뺀 변이를 회전으로는 잡지 못한다 |
| 안전 영역의 가로 화면 시험 | 컷아웃이 옆에 있는 가로 화면에서도 본다 | 세로에서는 컷아웃이 상태 표시줄 안이라 `displayCutout`을 뺀 변이를 가로에서 잡는다 |

기각한 대안:

| 대안 | 까닭 |
| --- | --- |
| `addJavascriptInterface` | 모든 프레임에 노출되고 출처를 가리지 않는다 |
| 레포에 Wrapper 없이 시스템 Gradle | CI와 로컬의 버전이 어긋난다 |
| buildSrc나 convention plugin | 모듈이 하나다 |
| Robolectric | 의존과 받을 것이 크다. 순수 Kotlin과 에뮬레이터로 나눈다 |
| `native.yml`에 job을 더하기 | `paths`가 워크플로 단위라 Android만 바뀌어도 macOS job이 돈다. T424와 같은 파일을 고친다 |
| Compose UI | 화면이 WebView 하나와 글 하나다 |
| 검증 메타데이터, 잠금 파일 | 직접 의존이 정확한 값이라 해석 결과가 정해진다. Dependabot이 검증 메타데이터를 고친다는 근거가 문서에 없다 |

## 완료 기준

- [x] `WebOrigin`, `LinkPolicy`, `ShellGate`의 JVM 테스트와 WebView 연결, 설정, 안전 영역, 키보드, 회전, 다크 모드의 에뮬레이터 테스트
- [x] 설계 표의 변이와 절반·느슨하게 하는 변이를 테스트가 잡는다. 잡지 못한 것은 까닭을 적는다
- [x] 로컬 `./gradlew testDebugUnitTest lintDebug assembleDebug assembleRelease`, `connectedDebugAndroidTest` 통과
- [x] `check-pr-workflow-keys.test.ts`, `check-pr-workflow-keys.ts .github/workflows`, `pr-check-steps.test.ts` 통과
- [ ] Android CI 두 job이 초록이다(PR에서 본다)

## 대화 기록

> **사용자**(2027-01-01): 안드로이드 개발 도구도 설치해줘
>
> **사용자**(2027-01-01): 최종적으로 네이티브 앱을 연동을 모두 마무리 하도록 회차를 더 진행해서 네이티브 앱 연동까지 진행해라

## 작업 로그

- 2027-01-02: 로컬 조건은 API 36 에뮬레이터(google_apis, arm64, 1080×2400, 제스처 내비게이션, WebView 133), JDK Corretto 17.0.12, build-tools 36.1.0이다.
  JVM 테스트 14개와 에뮬레이터 테스트 10개가 통과했다. 에뮬레이터 전체를 6번 이어 돌려 6번 모두 통과했다.
  - 같은 출처 `_blank` 시험은 처음에 그리기 전에 눌러 5번에 1번 실패했다. 누르기 전에 `postVisualStateCallback`을 기다리게 고친 뒤 `WebShellTest`를 8번 돌렸고,
    한 번은 테스트 실패 없이 Gradle이 실패했다(로그를 남기지 못했다). 그 뒤 전체 6번은 모두 통과했다.
  - 막은 이동과 하위 프레임은 "일어나지 않음"을 보므로 1.5초를 기다린다.
- 2027-01-02: 변이를 돌렸다. 잡은 것:
  - JVM: 호스트만 견줌, 스킴과 호스트만 견줌(포트 무시), 앞부분 일치, `allowLocalhost`를 늘 참, `localhost` 아닌 `http`도 받음, 하위 프레임도 밖으로, `http`도 밖으로,
    `ShellGate` 반대로, WebView 패키지 확인 뺌, 호스트 소문자 뺌, 기본 포트 뺌, 설정의 경로 받음, 설정의 userinfo 받음
  - 에뮬레이터: `CONSUMED`를 돌려주지 않음, `systemBars`만 비움, `ime`를 뺌, `displayCutout`을 뺌, padding을 주지 않음, `configChanges`를 뺌, `orientation`을 뺌, `uiMode`를 뺌,
    `allowFileAccess`·`allowContentAccess` 참, `setSupportMultipleWindows(true)`, JS 끔, DOM storage 끔, mixed content 호환 모드, WebViewClient를 달지 않음,
    밖으로 열면서 이동도 허용, 밖으로 열지 않음, 막을 것을 허용
  - 빌드: `1.14.+`와 `latest.release`는 빌드가 실패했다
- 2027-01-02: 잡지 못한 변이와 까닭:
  - `WebOrigin.of`가 `http`·`https` 밖의 스킴도 읽음: 결과가 같다. 그런 출처는 웹 출처와 같지 않고 `https`도 아니라 막힌다.
  - `configChanges`를 `orientation` 하나로 줄임: 회전이 Activity를 다시 만들지 않았다. 앱의 리소스에 크기 한정자가 없어 크기 변화가 다시 만들 조건이 되지 않는다(이벤트 로그에 `wm_on_destroy_called`가 없었다). 리소스에 크기 한정자가 생기면 달라진다.
  - `request.isForMainFrame` 대신 늘 메인 프레임: 다른 출처 `https` iframe과 `intent:` iframe을 띄워도 밖으로 연 기록이 없었다. WebView 133은 `http(s)` 하위 프레임을 이 함수에 넘기지 않고, `intent:`는 어느 프레임이든 막힌다.
  - `enableEdgeToEdge()`를 뺌: 대상 API 36이 API 35 이상 기기에서 끝까지 그리기를 강제해 API 36 에뮬레이터에서는 같다. API 26~34 기기는 재지 않았다.
  - 동적 버전 규칙(`failOnNonReproducibleResolution()`)을 뺌: 지금 값이 모두 정확해 빌드가 통과한다. 동적 버전을 넣은 변이로 규칙이 도는 것만 봤다.
- 2027-01-02: `adb reverse tcp:3000 tcp:3000`과 맥의 임시 정적 페이지로 debug 앱을 열어, 페이지가 `localhost:3000`에서 열리고 가로 화면에서 상태 표시줄, 컷아웃, 내비게이션 바 자리가 비는 것을 화면으로 봤다. 실제 웹(`apps/web`)으로는 열지 않았다.
  release APK의 매니페스트에는 `networkSecurityConfig`가 없고 `WEB_ORIGIN`은 `https://app.example.com`이다.
- 2027-01-02: `lintDebug`는 오류 0개, 경고 10개다. 새 버전 알림 6개, `SetJavaScriptEnabled`, 앱 아이콘 없음, `dataExtractionRules` 없음(백업 규칙은 a4에서 본다), `Uri.parse` 대신 KTX를 쓰라는 것이다.
- 2027-01-02: 에뮬레이터를 끄고 AVD는 남겼다. CI의 에뮬레이터(x86_64)에서 도는지는 PR에서 본다.
