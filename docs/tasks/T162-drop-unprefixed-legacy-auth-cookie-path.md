# T162 — 프로덕션 인증에서 접두사 없는 옛 이름 쿠키 경로를 지운다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-13
- 완료: 2026-12-13

## 배경

T052 B 전환기 코드가 프로덕션에서 접두사 없는 옛 이름 쿠키(`tooday_access`/`tooday_refresh`)를 인증에 읽는다.
`apps/bff/src/platform/config.ts`의 `loadCookieNames`가 `legacyCookieFallback`을 `BFF_LEGACY_COOKIE_FALLBACK`(기본 true)로
정하고, 프로덕션 overlay(`deploy/k8s/overlays/production/kustomization.yaml`)에는 이 값이 없어 켜진 채로 뜬다.
`apps/bff/src/modules/auth/token.ts`의 `readAuthCookie`는 `__Host-` 이름이 없으면 옛 이름을 읽는다.

접두사 없는 이름은 형제 하위 도메인이나 평문 http 응답이 `Domain=` 쿠키로 심을 수 있다(RFC 6265 §8.6 Weak Integrity).
공격자가 자기 리프레시 토큰을 피해자 브라우저의 `tooday_refresh`에 심으면 `auth.refresh`가 그 토큰으로 회전해 `__Host-`
쿠키에 공격자 세션을 써 준다. 피해자는 공격자 계정에 로그인된 채 일정을 입력하게 된다(세션 고정, OWASP WSTG-SESS-03).
보안 검토(2026-12-13)에서 `auth-cookie-prefix.test.ts`의 프로덕션 쿠키 설정으로 재현했다: 공격자 refresh 쿠키만 실은
`auth.refresh`가 200을 주고 새 `__Host-` 쿠키 두 개를 내렸으며, 그 쿠키로 조회한 현재 사용자가 공격자 이메일이었다.
host-only 제거 Set-Cookie는 Domain 쿠키를 지우지 못해 심은 쿠키가 남는다. 릴리즈 전이라 옮겨 올 옛 쿠키를 가진 사용자가 없다.

## 작업 내용

플래그 기본값을 바꾸지 않고 전환기 경로 자체를 지운다.

- `platform/config.ts`: `BffConfig`의 `legacyAccessCookieName`·`legacyRefreshCookieName`·`legacyCookieFallback`, 경고
  `LEGACY_COOKIE_FALLBACK_ENABLED`, `BFF_LEGACY_COOKIE_FALLBACK` 읽기를 지운다. `LEGACY_*_COOKIE` 상수는 값 그대로
  `DEVELOPMENT_*_COOKIE`로 이름을 바꾼다. `loadCookieNames`는 두 이름만 돌려준다.
- `modules/auth/token.ts`: `readAuthCookie`·`extractAccessToken`에서 옛 이름 인자를 지운다.
- `modules/auth/middleware.ts`(SSE `requireAuth`)·`app.ts`·`trpc/context.ts`: 옛 이름 인자, 옛 쿠키 존재 판별, 회전 때의 옛 이름
  제거 Set-Cookie를 지운다.
- `modules/auth/cookies.ts`: `legacyAuthCookieNames`·`serializeLegacyAuthCookieRemovals`를 지우고 로그아웃 제거는 두 이름만 쓴다.
- `platform/http-guards.ts` `cookieOriginGuard`: CSRF 자격증명 판별 이름은 액세스·리프레시 두 개다.
- 테스트: `auth-cookie-prefix.test.ts`를 접두사 이름만 쓰고 읽는 동작으로 다시 쓰고(세션 고정 회귀 포함), `config.test.ts`에서
  플래그 관련 단언과 describe를 지우고, 테스트 설정 6곳의 `legacyCookieFallback` 줄을 지운다.
- `docs/authentication-architecture.md` "쿠키 이름 접두사" 항목을 이 동작으로 고친다.

기각한 대안:
- 플래그 기본값만 false로 바꾸기: 전환기 코드·옛 이름 제거 헤더·CSRF 옛 이름 판별이 남아 구조가 그대로다.
- 프로덕션에서 `BFF_LEGACY_COOKIE_FALLBACK`이 설정돼 있으면 기동 거부: 배포 설정 어디에도 없는 값이라 예외 경로만 늘어난다.

바뀌지 않는 것: 화면, `__Host-` 쿠키 속성·수명, 개발 쿠키 이름(`tooday_access`/`tooday_refresh`), 네이티브 Bearer 경로,
실패한 refresh가 `__Host-` 두 개를 지우는 동작, CSRF·CORS 규칙, `.env.example`, 지난 태스크 문서.

## 완료 기준

- [x] 프로덕션 쿠키 설정에서 접두사 없는 리프레시 쿠키로 `auth.refresh`를 부르면 401이고 `__Host-` 제거 두 개만 내린다
- [x] 인증·SSE는 `__Host-` 이름만 읽고, 로그인·회전·로그아웃은 `__Host-` 두 개만 쓰거나 지운다
- [x] CSRF는 `__Host-` 리프레시 쿠키만 실린 Origin 없는 POST를 막는다
- [x] 옛 이름 경로를 되살리는 변이 7개와 `__Host-`만 뗀 이름(`tooday_at`/`tooday_rt`)을 읽는 변이 3개가 각각
  `auth-cookie-prefix.test.ts`에서 1개 이상 실패한다
- [x] bff typecheck, `biome check`, lint:deps, bff 전체 테스트 skip 0 통과(PG_TEST_URL, REDIS_TEST_URL)

## 대화 기록

> **사용자**: 이건 지금 서비스 릴리즈전 개발과정이고 요즘 보안이슈가 많아서 보안적으로 먼저 검토하면서 만들고싶다. 그래서 먼저 검토햐줬으면 한다. 작은거말고 일단 큰것만 있으면 하나말해봐
>
> **사용자**: 이건 배포전이고 내가 레포의 쥬인이 땨뮨에 보안문제를 내가 먼저 찾아서 방어해야한다
>
> **Claude**: 보안 검토 결론: 다른 사용자 데이터를 열람하거나 바꾸는 문제, 계정 탈취, 인증 우회 같은 치명적 문제는 찾지 못했습니다. 가장 큰 것은 프로덕션에서 기본으로 켜져 있는 "옛 이름 쿠키 폴백"이고, 위험도는 중간입니다. 공격자가 피해자를 자기 계정에 로그인시켜 피해자가 입력한 일정을 볼 수 있으며, 로컬에서 재현했습니다.
>
> [중략]
>
> 이 폴백은 "예전에 접두사 없는 이름으로 로그인한 사용자"를 옮겨 오려고 만든 코드입니다. 아직 배포 전이라 프로덕션에 옛 쿠키를 가진 사용자가 없습니다. 그래서 끄는 대신 통째로 걷어내는 것을 제안드립니다.
>
> [중략]
>
> **사용자**: 지금 조사한 내용도 회차 후보에 두자
>
> [중략]
>
> **사용자**: 회차를 2개만 더 진행해보자

## 작업 로그

- 2026-12-13: 아키텍처 설계(42회차). 초안 diff를 main 27588a5에 적용해 확인했다.
- 2026-12-13: 구현. 초안 diff를 그대로 적용했다. `auth-cookie-prefix.test.ts`로 변이를 하나씩 넣어 확인했다: 컨텍스트 리프레시가
  옛 이름도 읽기 1 fail, 컨텍스트 액세스가 옛 이름도 읽기 1, `readAuthCookie` 폴백 3, SSE가 옛 이름도 읽기 1, CSRF 이름에서
  리프레시 빼기 1, 로그아웃이 옛 이름도 지우기 1, 회전 때 옛 이름 지우기 2.
- 2026-12-13: 검증. bff typecheck, `biome check`, lint:deps 통과, bff 전체 632 pass / 0 skip / 0 fail(PG16·Redis 로컬, 전용 테스트 DB).
- 2026-12-13: 리뷰 반영. 리프레시 회전·SSE 테스트가 개발 이름 하나만 봐서 `__Host-`만 뗀 이름을 읽는 변이가 0 fail이었다.
  두 테스트가 개발 이름과 `tooday_rt`/`tooday_at`을 모두 보게 했다. 변이: 컨텍스트 리프레시가 `tooday_rt`도 읽기 1 fail,
  `readAuthCookie`가 접두사 뗀 이름도 읽기 3, SSE가 `tooday_at`도 읽기 1. 앞의 변이 7개도 다시 돌려 같은 결과를 확인했다.
