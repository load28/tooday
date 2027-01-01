# T418 — 최소 앱 버전을 플랫폼마다 설정으로 정한다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2027-01-01
- 완료: 2027-01-01

## 배경

`pub.appConfig`의 `minSupportedAppVersion`은 `apps/bff/src/modules/pub/router.ts`에 `'0.0.0'` 하나로 고정돼 있었다.
낡은 앱을 막으려면 코드를 고쳐야 하고 iOS와 Android를 가릴 수 없다([native-bridge-design.md](../native-bridge-design.md) 8절).
저장소에서 이 칸을 읽는 코드는 BFF 테스트뿐이라 모양을 바로 바꿔도 된다.

버전의 모양은 Apple의 [`CFBundleShortVersionString`](https://developer.apple.com/documentation/bundleresources/information-property-list/cfbundleshortversionstring)을 따른다. 점으로 나눈 정수 셋이다.

## 작업 내용

1. `packages/shared/src/pub.ts`: `minSupportedAppVersion`이 `{ ios, android }`다. 값은 점으로 나눈 정수 셋이고 정수마다 다섯 자리까지다.
2. `apps/bff/src/platform/config/native-app.ts`: `BFF_MIN_APP_VERSION_IOS`, `BFF_MIN_APP_VERSION_ANDROID`를 읽는다. 비어 있으면 `0.0.0`이고, 형식이 틀리면 이름만 담은 `ConfigError`로 기동하지 않는다. 형식은 계약의 스키마로 검사한다.
3. `pubRouter`를 `createPubRouter({ minSupportedAppVersion })`로 바꾸고 `app.ts`가 설정값을 넘긴다.
4. `.env.example`, `deployment.md`, `native-bridge-design.md` 8절을 고친다.

`version`, `features`, `Cache-Control`, 세션을 확인하지 않는 프로시저 목록은 그대로다. production overlay도 바꾸지 않는다.

### 기각한 대안

| 대안 | 까닭 |
| --- | --- |
| 환경 변수 하나에 JSON | 어느 플랫폼이 틀렸는지 알리기 어렵고 ConfigMap에서 읽기 나쁘다 |
| DB에 두고 화면에서 바꾸기 | 관리 화면과 권한이 필요하다. 지금은 배포로 바꾸면 된다 |
| 서버가 앱 버전을 받아 판단 | `pub.*`은 누구에게나 같은 답이어야 공유 캐시에 담긴다 |
| 틀린 값을 `0.0.0`으로 보기 | 막으려던 앱이 조용히 통과한다 |

## 확인한 것

**테스트.** 로컬(bun 1.3.13, 전용 PostgreSQL·Redis)에서 돌렸다.

- 설정: 둘 다 없음, 하나만 있음, 둘이 다름. 틀린 값 일곱(`1.2`, `v1.2.3`, `1.2.3-beta`, `1.2.3.4` 등)을 두 플랫폼에서 거절하고 오류에는 이름만 있다.
- 앱: iOS와 Android에 다른 값을 주면 `pub.appConfig`가 그대로 답하고 나머지 칸은 같다.
- shared 91개와 web 1,125개는 모두 통과했다. bff는 2,077개 중 13개가 실패했고 skip은 0이다. 고치지 않은 main(6e087a19)도 같은 조건에서 같은 13개가 실패한다.
- PR CI(bun 1.4.5)에서는 bff 2,077개가 모두 통과한다([실행 53142117973](https://github.com/load28/tooday/actions/runs/53142117973), 커밋 87449914). 로컬 실패 가운데 `fatal-errors.test.ts`의 3개는 bun 1.3.13이 찍는 스택의 첫 줄이 `Error: conn lost`가 아니라 `Error`라서 난다. 나머지 10개(Redis 끊김, 프로세스 종료, 포트 상한)는 하나씩 원인을 보지 않았다.

**실제 BFF.** 전용 PostgreSQL·Redis로 BFF를 띄워 봤다. iOS `10.0.0`, Android `9.1.2`로 띄우면 `pub.appConfig`가 그 값을 답하고 `Cache-Control`은 그대로다. Android를 `1.2.3-beta`로 두면 이름을 담은 `process_fatal_error` 한 줄을 남기고 1로 끝난다.

**변이.** `native-app-config.test.ts`, `config.test.ts`, `app.test.ts`(148개)를 로컬에서 돌렸다. 고치지 않은 코드에서는 모두 통과한다.

| 변이 | 실패한 테스트 |
| --- | --- |
| 환경 변수 이름 둘을 맞바꿈 | 2 |
| Android가 iOS 값을 읽음 | 9 |
| iOS가 Android 값을 읽음 | 9 |
| 라우터가 둘 다 `0.0.0`으로 답함 | 1 |
| 라우터가 Android만 `0.0.0`으로 답함 | 1 |
| 라우터가 둘을 맞바꿔 답함 | 1 |
| `app.ts`가 설정 대신 `0.0.0`을 넘김 | 1 |
| 형식 검사를 뺌 | 14 |
| iOS만 검사함 | 7 |
| Android만 검사함 | 7 |
| 틀린 값을 `0.0.0`으로 봄 | 14 |
| 오류에 받은 값을 실음 | 14 |
| 정규식의 `$`를 뺌 | 6 |
| 정규식의 `^`를 뺌 | 4 |
| 자릿수 상한을 뺌 | 2 |
| `version`을 바꿈 | 1 |

## 한계

- 앱에서 이 값을 읽고 막는 코드는 아직 없다.
- 값을 올려도 바로 퍼지지 않는다. 공유 캐시가 없으면 5분까지(`max-age`), 두면 통틀어 약 70분까지(`s-maxage` 10분 + `stale-while-revalidate` 60분) 늦을 수 있다.

## 완료 기준

- [x] 플랫폼마다 다른 값을 설정으로 정하고 `pub.appConfig`가 그대로 답한다
- [x] 형식이 틀리면 이름만 알리고 기동하지 않는다
- [x] 변이 열여섯을 테스트가 잡는다
- [x] `lint:deps` / `typecheck` / `biome check`

## 대화 기록

> **사용자**(2027-01-01): 자 이 지침을 이용해서 설계된 네이티브 앱 연동을 시작해보자

> **Claude(코디네이터, 설계 전달)**: T418 "최소 앱 버전을 플랫폼마다 설정으로 정한다"를 처음 구현한다. [중략] 설계에 적힌 네 몫의 파일만 고친다. docs/native-bridge-design.md는 측정 PR(T415, T420)도 고치니 8절의 해당 줄만 좁게 고친다. [중략] PR을 열면 멈추고 보고한다.

## 작업 로그

- 2027-01-01: 구현. 설계는 늦어지는 시간을 5분까지로 적었지만 `pub.appConfig`의 `Cache-Control`에는 `s-maxage=600`과 `stale-while-revalidate=3600`도 있어 문서에 함께 적었다.
- 2027-01-01: 리뷰 반영. `deployment.md`의 새 절을 "필수 운영 설정" 본문 뒤로 옮기고(R1), 늦어지는 시간의 출처와 공유 캐시를 둘 때의 최악값을 적었으며(S1), 로컬 실패를 CI 결과와 견줘 적었다(S2).
