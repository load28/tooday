# T462 — Android 앱이 켤 때 최소 버전을 읽고 너무 낡았으면 막는다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2027-01-02
- 완료: 2027-01-02

## 배경

iOS의 T461과 같은 자리다. `pub.appConfig`의 `minSupportedAppVersion.android`(T418)를 읽는 코드가 Android에 없어 너무 낡은 앱을 막지 못한다.

## 작업 내용

- `AccountApi.minimumAndroidVersion`: `GET /trpc/pub.appConfig`로 `minSupportedAppVersion.android`를 문자열일 때만 읽는다. 오프라인·2xx가 아님·형식이 다르면 `null`이다. `HttpClient`에 `get`을 더했다.
- `app/AppVersion.kt`: `주.부.수` 세 자리(자리마다 숫자 1~5개)를 읽고 자리마다 숫자로 견준다. 어느 쪽이든 읽지 못하면 막지 않는다.
- `AppModel.checkVersion`: 시작과 나란히 따로 도는 실행기(`AppGraph.versionChecker`)에서 확인한다. 낡았으면 `blocked`를 세우고 `Screen.UpdateRequired`로 간다. 막힌 뒤에는 웹 열기가 표를 받지 않고, `move`가 업데이트 화면 밖으로 가는 전환을 모두 무시한다(날아가던 시작·웹 열기·세션 끝 포함).
- `MainActivity`: 업데이트 화면에 "새 버전이 필요해요. Play 스토어에서 TooDay를 업데이트해 주세요."를 보인다.

## 완료 기준

- [x] `AppVersionTest`(자리마다 숫자로 견줌, 다섯 자리, 읽을 수 없으면 막지 않음), `AppModelTest`(무엇을 보이든 막음, 시작이 늦게 끝나도 막음(로그인·로그아웃), 날아가던 웹 열기가 실패해도 막음, 막힌 뒤 표를 받지 않고 못 벗어남, 막힌 뒤 시작하지 않음, 최신 앱은 통과), `AccountApiTest`(GET 주소, 쓸 수 없는 답, 오프라인)
- [x] JVM 시험 전체, `compileDebugAndroidTestKotlin`, `lintDebug`, `assembleDebug` 통과. 변이: `move`의 막음·`openWeb`의 막음 빼기, 자리 길이 `{1,4}`가 잡혔다
- [ ] 에뮬레이터 확인 보류: `.claude/pending-simulator-checks.md`에 적었다

## 대화 기록

> **사용자**(2027-01-02): 멈추지말고 계속진행해 알아서 네이티브 앱 연동을 마무리해라

## 작업 로그

- 2027-01-02: iOS T461의 최종 설계(막음 표시, 웹 열기 막음, 화면 전환 안전망)를 따라 만들었다. 시작의 막음 확인은 화면 검사와 겹쳐 두지 않았다.
- 2027-01-02: 리뷰 반영. 500 답에 올바른 모양의 본문을 실어 상태 검사를 시험하고(S1), main의 T461을 합쳐 설계 문서에 두 플랫폼을 함께 적었다(R1).
