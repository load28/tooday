# T283 — BFF 테스트의 설정을 한 곳에서 만든다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-23
- 완료: 2026-12-23

## 배경

앱을 띄우는 BFF 테스트 일곱 파일이 `BffConfig`의 필드 25개를 저마다 적는다(main 58c9c93 기준, 모두 `apps/bff/src/`).

`app.test.ts:59`, `app.security.test.ts:46`, `auth-abuse.test.ts:58`, `auth-cookie-prefix.test.ts:40`, `multi-instance.test.ts:35`, `password-policy.test.ts:25`, `resource-protection.test.ts:66`

- 필수 설정 하나를 더하면 타입 오류가 9곳에서 난다. 그중 7곳이 이 파일들이다.
- 테스트가 기대는 값(프록시 단계, 보안 쿠키)이 기대지 않는 20여 줄에 묻힌다.

## 작업 내용

목적 하나: 테스트용 설정을 `apps/bff/src/platform/config/testing.ts`의 `testConfig(overrides)`에 한 번만 적는다. 테스트에는 기대는 값만 남긴다. 제품 코드는 바꾸지 않는다.

파일의 자리와 함수 이름은 `platform/db/testing.ts`의 `testDatabase`와 같은 꼴이다.

| 파일 | 남는 덮어쓰기 |
| --- | --- |
| `app` | 테스트가 넘기는 값 |
| `app.security` | origin(`WEB_ORIGIN`), 본문 상한, 테스트가 넘기는 값 |
| `auth-abuse` | 비밀값 둘, 프록시 1단계, 요청 한도, 테스트가 넘기는 값 |
| `auth-cookie-prefix` | origin, 운영 쿠키 이름 둘, `cookieSecure`, 접근 토큰 수명, 갱신 토큰 절대 수명 |
| `multi-instance`, `password-policy` | 없음 |
| `resource-protection` | 프록시 1단계 |

본문 상한과 토큰 수명 둘은 지금 `testConfig`의 기본값과 같다. 그래도 적는다. `app.security`는 100KB 경계를, `auth-cookie-prefix`는 `Max-Age=60`과 `Max-Age=120`을 숫자로 기대하므로, 그 숫자가 어디서 왔는지 같은 파일에서 읽히게 하려는 것이다.

### 기각한 대안

`loadConfig({ NODE_ENV: 'test' })`로 만들기: 토큰 수명이 테스트가 기대는 1분이 아니라 제품의 기본값이 된다. 설정 읽기가 틀리면 앱 테스트까지 함께 실패한다.

### 바뀐 값

옛 설정과 새 설정을 필드마다 견주니 다른 것은 셋이다.

| 필드 | 달라진 파일 | 영향 |
| --- | --- | --- |
| `jwtSecret` | `app`, `app.security`, `auth-cookie-prefix`, `multi-instance`, `password-policy` | 값에 기대는 테스트가 없다 |
| `emailHashSecret` | `app`, `app.security` | 값에 기대는 테스트가 없다 |
| `logFormat` (`json` → `pretty`) | `auth-abuse`, `multi-instance`, `password-policy`, `resource-protection` | 로거를 넘기지 않은 앱의 출력 모양에만 쓰인다. 넷 가운데 그런 것은 `password-policy`뿐이고, 출력을 검사하지 않는다 |

`config.test.ts`가 적은 개발 기본값 전체는 기본값을 고정하는 것이라 그대로 둔다.

## 확인한 것

작업 환경에 `node_modules`가 없어 CI 임시 커밋으로 쟀다. 옛 코드와의 비교는 설계 때(실행 51261140007), 덮어쓰기는 이 브랜치에서(실행 51263559279) 쟀다. 두 번 잰 코드는 같고, 임시 파일은 되돌렸다. 그 뒤에 더한 것은 본문 상한과 토큰 수명 둘, 지금 기본값과 같은 덮어쓰기 셋뿐이다.

- **일곱 파일의 테스트가 앞뒤 모두 205개 통과한다.** BFF 전체 1,462개, 타입 검사, Biome, 의존 규칙도 통과한다.
- **필수 설정 하나를 더할 때의 타입 오류가 9곳에서 3곳으로 준다.** 남은 셋은 설정을 읽는 곳, `config.test.ts`, `testConfig`다.
- **그 셋을 뺀 덮어쓰기 13개를 하나씩 뺐고 11개에서 테스트가 실패한다.** 13개에는 테스트가 넘기는 값을 합치는 것도 든다. 빼도 통과하는 둘은 까닭이 있어 남긴다.
  - `app.security`의 origin: 지금 기본값과 글자가 같다. 그 파일의 요청이 `WEB_ORIGIN`으로 나가므로 남긴다.
  - `auth-abuse`의 `jwtSecret`: 빼면 "이메일 해시가 JWT 비밀값으로 만든 것이 아니다"라는 검사가 실제 설정과 상관없는 값을 견준다.
- **제품 코드는 `testing.ts`를 가져오지 않는다.** 가져오는 것은 테스트 일곱 파일뿐이다.

## 한계

- 제품 코드가 `testing.ts`를 가져오는 것을 막는 규칙은 없다. 전부터 있던 `platform/testing.ts`, `platform/db/testing.ts`, `platform/redis/testing.ts`도 같다. `.dockerignore`는 `*.test.ts`를 빼지만 `testing.ts`는 그 이름에 걸리지 않아, 파일은 BFF 이미지에 들어간다. 가져오는 제품 코드가 없어 실행되지는 않는다.
- `createApp`에 메모리 저장소를 끼우는 코드도 테스트 파일마다 되풀이된다. 이 태스크에서는 다루지 않는다.

## 완료 기준

- [x] 테스트용 `BffConfig` 전체를 적는 곳이 `testConfig` 하나다(기본값을 고정하는 `config.test.ts` 제외)
- [x] 옛 설정과의 비교에서 다른 것이 "바뀐 값"의 셋뿐이다
- [x] 일곱 파일의 테스트 수와 결과가 그대로다
- [x] 타입 검사, Biome, 의존 규칙이 통과한다(PR의 CI에서 다시 확인한다)

## 대화 기록

> **사용자**: 주간한도 90프로까지 진행해보자

> **사용자**: 회차에 4개를 수향하도록하고 3,4번같은 내용도 골고르 포함시키도록하자 지금은 너무 편향됨

> **Claude(코디네이터, 설계 전달)**: load28/tooday의 95회차 T283을 구현하는 개발 세션입니다. [중략]
>
> 할 일: BFF 테스트 일곱 파일이 따로 적는 BffConfig 25개 필드를 apps/bff/src/platform/config/testing.ts의 testConfig(overrides) 하나로 모으고, 테스트에는 기대는 값만 남깁니다. 제품 코드는 바꾸지 않습니다. [중략]
> - 그대로여야 할 것: 일곱 파일의 테스트 수와 결과(앞뒤 205개 통과), 기본값을 고정하는 config.test.ts의 기대값, auth-abuse의 기존 주석. testing.ts가 제품 번들이나 제품 코드에서 쓰이지 않는지도 봐 주세요.
> - 개발에 맡긴 것: 함수 이름. createApp에 메모리 저장소를 끼우는 반복은 다른 PR의 일입니다. [중략]

> **Claude(개발)**: **T283 설계에 동의하고, 바로 구현합니다.** 시안은 main 58c9c93에 그대로 적용되고, 제품 코드에서 `testing.ts`를 가져오는 곳은 없습니다.
>
> 설계 문서의 숫자 하나는 고쳐서 적겠습니다.
>
> - **덮어쓰기 변이:** "12개 가운데 11개 실패"의 12개에는 "필수 설정 더하기"가 들어 있습니다. 덮어쓰기를 뺀 것은 11개이고, 그중 10개가 실패합니다.
> - **빠진 변이 둘:** `auth-abuse`의 `jwtSecret`과 `auth-cookie-prefix`의 갱신 쿠키 이름은 재지 않았습니다. 둘을 더해 13개로 다시 재겠습니다.
> - **`auth-abuse`의 `jwtSecret`:** 빼도 테스트는 통과할 것으로 봅니다. 그래도 남깁니다. 빼면 "이메일 해시가 JWT 비밀값으로 만든 것이 아니다"라는 검사가 실제 설정과 상관없는 값을 견주게 됩니다.
>
> 함수 이름은 `testDatabase`와 같은 꼴인 `testConfig`로 둡니다.

> **Claude(코디네이터)**: 설계 동의와 고친 숫자, 변이 둘을 더하는 것 모두 좋습니다. auth-abuse의 jwtSecret을 남기는 까닭도 맞습니다. [중략]

> **Claude(리뷰)**: [중략]
>
> **S1. 테스트가 숫자로 기대하는 설정 셋이 기본값으로 숨었습니다.** [중략] 60과 120이 어디서 왔는지 그 파일만 읽어서는 알 수 없습니다. 두 파일의 `testConfig({ ... })`에 이 셋을 적기를 권합니다. [중략]
>
> **S2. 태스크 문서의 "BFF 이미지는 `src`를 통째로 담으므로"는 사실과 조금 다릅니다.** [중략]

> **Claude(코디네이터)**: PR #296 리뷰와 아키텍처 대조가 모두 필수 지적 없이 끝났습니다. [중략] "테스트에는 기대는 값만 남긴다"는 이 PR의 목적에 맞아 둘 다 반영을 권합니다. [중략]

## 작업 로그

- 2026-12-23: `testConfig`를 만들고 테스트 일곱 파일의 설정을 바꾸고, 옛 설정과 필드마다 견주고, 덮어쓰기 13개를 하나씩 빼 보았다.
- 2026-12-23: 리뷰의 제안 둘을 반영했다. 옛 설정과의 비교 결과는 같다.
