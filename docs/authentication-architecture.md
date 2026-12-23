# 인증 아키텍처 설계

## 전체 아키텍처

```
[웹뷰 앱 (TanStack Start)]
        ↓ tRPC (React Query)
[BFF (Hono + tRPC)]
        ↓ HTTP (인증 헤더 주입)
[API 서버]
```

- 웹뷰 전용 앱 (SEO 불필요)
- TanStack Start는 클라이언트 중심 SSR 프레임워크로 사용
- BFF가 인증의 관문 역할을 담당
- Start의 서버 함수는 최소한으로 사용

## 역할 분리

### TanStack Start

- SSR: 첫 화면을 빠르게 띄우는 용도
- beforeLoad: 인증 여부 확인 → 미인증 시 redirect (이것만)
- 서버 함수: 보안 또는 꼭 필요한 상황 아니면 사용하지 않음

### BFF (Hono + tRPC)

- 로그인/로그아웃 처리 (Set-Cookie)
- 쿠키 파싱 → 세션 검증 → 인증 헤더 주입
- 모든 데이터 API 프록시
- 필요 시 데이터 어그리게이션 (여러 API 합성)

### API 서버

- 비즈니스 로직 및 데이터 처리
- BFF로부터 인증 헤더를 받아 유저 식별

## 토큰 모델 (액세스 / 리프레시)

세션을 단일 불투명 토큰이 아니라 **성질이 다른 두 토큰**으로 나눈다.

| | 액세스 토큰 | 리프레시 토큰 |
|--|-----------|-------------|
| 형태 | JWT (HS256, `hono/jwt`) | 불투명 랜덤 문자열 |
| 저장 | **저장 안 함**(무상태) | Redis/DB에 해시로 저장 |
| 내용 | `userId(sub)` + `sid` + `exp` | 없음(키일 뿐) |
| 검증 | 서명·만료(무상태) + 세션 라이브니스 1회 | 저장소 조회 |
| 수명 | 짧다 (기본 15분) | idle 14일(슬라이딩) / absolute 90일(하드캡) |
| 쓰임 | 매 요청 인증 | 액세스 만료 시 재발급 |

- **핫패스가 유저 조회를 안 탄다** — 매 요청은 액세스 JWT 서명·만료 검증(`AccessTokenService`)
  + 세션 라이브니스 체크 1회(아래)만 한다. 유저 프로필은 JWT에 담지 않고 `auth.getCurrentUser`에서만
  지연 조회한다(프로필 변경이 토큰 만료까지 지연되지 않게).
- **두 토큰 모두 httpOnly 쿠키**(`tooday_access`, `tooday_refresh`)로 내려 SSR 인증이 쿠키
  포워딩으로 그대로 동작한다. 네이티브/웹뷰 브릿지는 쿠키를 못 쓰므로 body의 토큰을
  `Authorization: Bearer`로 싣는다.
- **쿠키 이름 접두사**(T052): 프로덕션 쿠키 이름은 `__Host-tooday_at`/`__Host-tooday_rt`다(Secure, Path=/,
  Domain 없음을 브라우저가 강제 → 하위 도메인의 쿠키 덮어쓰기 차단). 프로덕션에서 접두사 없는 이름을 설정하면
  기동 실패. 프로덕션은 인증·SSE·CSRF 판별에 설정한 두 `__Host-` 이름만 보고, 접두사 없는 이름(`tooday_access`/`tooday_refresh`)은
  읽지도 지우지도 않는다(T162) — 형제 하위 도메인이나 평문 응답이 심을 수 있는 이름이라 자격증명으로 받으면 세션 고정이 된다(RFC 6265 §8.6).
  개발(http)은 접두사 쿠키를 저장하지 못하므로 접두사 없는 이름을 쓴다.
- **토큰 본문 응답은 네이티브만**(T051): `auth.login`/`signup`/`refresh`는 요청 헤더 `X-Client: native`가
  있을 때만 본문에 `accessToken`/`refreshToken`을 싣는다. 웹(브라우저) 응답은 쿠키 + `user`(refresh는 `{ ok: true }`)뿐이라
  토큰이 JS에 닿지 않는다. `X-Client`는 BFF CORS `allowHeaders`에 넣지 않는다 — 교차 출처 브라우저 JS(XSS 포함)는
  이 헤더를 붙일 수 없고, CORS를 타지 않는 RN 네이티브 HTTP(`fetch`)만 붙일 수 있다. 따라서 네이티브 브릿지의 인증
  호출은 WebView 안의 JS가 아니라 RN 네이티브 레이어에서 해야 한다.
- **로그아웃 폐기**(T051): `auth.logout { refreshToken? }`은 액세스가 만료돼도 동작한다(publicProcedure).
  웹은 리프레시 쿠키로, 네이티브는 body의 `refreshToken`으로 서버 세션을 폐기한다.

### 만료 두 축 — 슬라이딩 idle + absolute 하드캡

"짧게 가져가되 활성 유저는 안 끊긴다"를 동시에 만족시키는 표준. 이 두 축은 **리프레시 토큰**에 붙는다(액세스는 그냥 짧게 만료).

- **idle(슬라이딩)**: 회전할 때마다 `now+idle`로 리셋. 활성 유저는 15분마다 회전하니 계속 살아있고, 방치하면 idle 안에 죽는다.
- **absolute(하드캡)**: 로그인 시 박히고 회전해도 안 늘어난다. 90일이 지나면 아무리 활발해도 재로그인.

### 회전(rotation) + 재사용 탐지 — OAuth 2.0 BCP

- 리프레시를 쓸 때마다 **새 토큰으로 교체**하고 옛 토큰은 `superseded` 마킹(만료까지 보존).
- 같은 세션(`session_id`)을 공유한다. **이미 회전된(superseded) 토큰이 다시 제시되면 탈취 신호**로 보고 세션 전체를 무효화한다 — 탈취범이 회전시킨 뒤 정당 사용자(또는 그 반대)가 옛 토큰을 쓰는 순간 세션 전체가 죽어 피해가 제한된다.
  회전하고 20초 안에 다시 온 것은 거절만 하고 세션을 살려 둔다(T063).

#### 갱신 키 — 답을 잃은 갱신의 재시도 (T267)

서버가 토큰을 바꾼 뒤 그 답이 사라지면 클라이언트는 옛 토큰만 갖고 있다. 이 재시도를 도난과 구별하려고 클라이언트가
갱신마다 무작위 **갱신 키**(`refreshKey`)를 본문에 싣고, 답을 받을 때까지 같은 키로 다시 보낸다.

| 온 옛 토큰 | 갱신 키 | 서버 |
| --- | --- | --- |
| 아직 안 바뀌었다 | 있거나 없다 | 새 토큰을 준다 |
| 바뀌었고 새 토큰은 안 쓰였다 | 바꿀 때와 같다 | 그때의 새 토큰을 다시 준다. 옛 토큰이 만료됐으면 거절만 한다 |
| 바뀌었고 새 토큰도 쓰였다 | 무엇이든 | 위의 재사용 규칙 |
| 바뀌었다 | 다르거나 없다 | 위의 재사용 규칙 |

- 새 토큰이 "쓰였다"는 그 토큰으로 다시 갱신했다는 뜻이다. 함께 준 액세스 토큰을 쓴 것은 보지 않는다.
- 다시 주는 횟수에는 따로 상한이 없고 갱신의 IP 한도(`refreshIp`)를 함께 센다. 다시 줄 때도 `sessions_valid_after`를 읽고, 세션이 폐기됐으면 주지 않는다.
- 다시 주는 기간을 시간으로 자르지 않는다. 답을 잃은 뒤 언제 다시 보낼지 알 수 없고(갱신 중에 덮은 노트북), 옛 토큰과 키를 함께 가진 쪽이 얻는 것은 갱신의 답을 훔친 것과 같다.
- 새 토큰은 `HMAC-SHA256(seed, 옛 토큰:갱신 키)`다. 저장소에는 무작위 `seed`와 해시만 두므로(SQL `successor_seed`, Redis `successor`), 저장소가 새도 옛 토큰과 갱신 키의 원문 없이는 새 토큰을 만들 수 없다.
- 훔친 쪽은 갱신 키를 모른다. 먼저 갱신하고 새 토큰을 쓰지 않은 채 기다려도, 주인이 옛 토큰을 내는 순간 드러난다.
- 웹은 보내기 전에 키를 `localStorage`에 적어 창을 닫아도 다음 창이 이어 쓴다(`refresh-key.ts`). 성공이나 401을 받을 때만 버린다. 네트워크 오류, 30초 상한, 5xx, 429와 다른 4xx는 서버가 토큰을 판단한 답이 아닐 수 있어 남긴다. 이 키만으로는 아무것도 할 수 없다. 리프레시 토큰은 httpOnly 쿠키에 있다.
- 네이티브 클라이언트도 같은 규칙을 지킨다. 재시도가 아니면 새 키를 만들고, 보내기 전에 리프레시 토큰과 같은 안전한 저장소에 적고, 성공이나 401을 받으면 버린다. 키가 없는 요청도 받지만, 답을 잃으면 재사용 규칙을 따른다.

바탕은 [RFC 9700 4.14.2](https://www.rfc-editor.org/rfc/rfc9700.html#section-4.14.2)의 회전과 재사용 탐지이고, 키의 규칙은 IETF 작업반 초안
[draft-ietf-mailmaint-oauth-public-07](https://datatracker.ietf.org/doc/html/draft-ietf-mailmaint-oauth-public-07) 6.4절의 `refresh_key`를 따른다(표준은 아니다).

### 즉시 무효화 — 세션 라이브니스 체크 (session liveness)

무상태 JWT는 그 자체로는 만료 전 무효화가 불가하다. 그래서 액세스 JWT에 **`sid`(OIDC
세션 id 클레임)**를 심고, 매 요청 서명·만료 검증 뒤 **세션이 살아있는지 한 번 확인**한다
(`session-liveness.ts` — tRPC 컨텍스트와 SSE 미들웨어가 공유). 로그아웃·
재사용 탐지가 세션을 폐기하면 아직 만료 안 된 액세스도 **다음 요청에서 곧바로 거부**된다.
열린 SSE는 핑(25초)마다 이 세션 확인(`isSessionStillLive`, 라이브니스·`sessions_valid_after`)을 다시 해, 폐기된 세션의 스트림을 닫는다.

- **세션 = 리프레시 회전 계보.** 자기 리프레시 토큰으로 존재하며, 폐기되면 사라진다
  (`isSessionLive(sid)`). 조회처는 Redis `EXISTS`(인메모리, 1ms 미만) 또는 DB 인덱스 조회.
- **fail-closed**: 라이브니스 저장소가 응답하지 못하면 거부한다(가용성보다 보안 우선).
- **비밀번호 변경**은 새 비밀번호 해시와 `users.sessions_valid_after`를 한 UPDATE 문으로 바꿔, 한쪽만 바뀐 상태가
  남지 않는다. cutoff 캐시·세션 폐기·SSE 닫기는 그 뒤에 한다. 세션 폐기가 실패해도 이 시각보다 이른 초에 발급한
  액세스 토큰과, 이른 초에 만든 세션의 갱신은 거부된다. 다만 cutoff 캐시에 옛 값이 남은 인스턴스는 캐시가 갱신되거나
  만료될 때까지(최대 30초) 받아들이고, 그 사이 갱신된 액세스 토큰은 만료 때까지 통한다. 무효화 시각을 읽고 토큰을
  바꾸기 직전이던 갱신(T266)도 세션 폐기가 실패하면 같다. 두 경우 모두 다음 갱신은 거부된다.
- **계정을 바꾸는 쓰기는 감사 기록과 한 트랜잭션이다**(T246). 가입, 비밀번호 변경, `sessions_valid_after` 갱신, 계정 삭제가
  users 행을 바꾸면 `audit_events`에 행이 정확히 하나 함께 커밋된다(`platform/db/audit.ts`). 기록에 실패하면 변경도 되돌아간다.
  무엇이 남고 어떻게 보는지는 [침해 대응 런북](security/incident-response.md#감사-기록-audit_events)에 있다.
- **확인한 비밀번호는 쓰는 순간에 다시 본다**(T241). 비밀번호 변경과 계정 삭제는 확인한 비밀번호가 아직 저장된 비밀번호일
  때만 쓰는 한 문장이다. 로그인은 세션을 저장한 뒤 비밀번호가 그대로인지 다시 읽고, 바뀌었으면 세션을 폐기하고 토큰을 내주지
  않는다. 그래서 변경과 겹친 로그인은 여기서 거절되거나 변경의 세션 폐기로 끝난다. 폐기가 실패하면(변경은 500) 다시 읽기를
  먼저 통과한 세션은 남을 수 있다. 비밀번호를 바꾼 기기에 새 세션을 줄 때도 같다.
- 트레이드오프: 핫패스가 "조회 0"이 아니라 라이브니스 조회 1회를 탄다.

#### 규모별 선택 (왜 이 방식인가)

즉시 무효화 vs 매 요청 조회 비용은 규모로 갈린다:

- **초대형 서비스**: 매 요청 중앙 조회의 지연·의존성이 부담이라, 라이브니스 체크를 생략하고
  **짧은 액세스 TTL로 무효화 창을 좁히는**(즉시성 포기) 쪽을 택하기도 한다.
- **중소 규모**: 라이브니스 체크(Redis 1회)로 **정확성(즉시 무효화)과 성능**을 함께 챙긴다.
  TooDay는 이쪽 — Redis 인메모리 조회라 비용이 작다.

## 로그인 플로우

```
1. 사용자 → 로그인 폼 (클라이언트 컴포넌트)
2. → tRPC mutation (auth.login) 호출
3. → BFF가 자격 증명 검증
4. → 리프레시 토큰 발급(Redis/DB 저장) → 확인한 비밀번호가 그대로인지 다시 읽기 → 액세스 JWT 서명
5. → Set-Cookie로 액세스·리프레시를 httpOnly 쿠키에 설정 + body에 토큰 쌍(브릿지용)
6. → 클라이언트에 성공 응답
```

### 재발급 플로우 (액세스 만료 시)

```
1. 요청이 401 (액세스 JWT 만료)
2. → 클라이언트가 auth.refresh 호출 (리프레시 쿠키 + 갱신 키)  ← 웹은 single-flight로 한 번만
3. → BFF가 아직 회전되지 않은 토큰이거나 답을 잃은 갱신의 재시도면 그 사용자의 sessions_valid_after를 읽는다. 읽지 못하면 500이고 토큰은 그대로다
4. → 리프레시 회전: 옛 토큰 supersede, 새 토큰 발급(idle 슬라이딩, absolute 캡). 이미 회전된 토큰이면 여기서 재시도와 재사용을 가린다
5. → 읽어 둔 시각보다 이른 초에 만든 세션이거나 사용자가 없으면 세션을 폐기하고 401
6. → 새 액세스·리프레시 쿠키 Set-Cookie
7. → 클라이언트가 원요청 재시도
```

3이 4보다 앞인 이유(T266): 회전은 되돌릴 수 없다. 회전한 뒤에 DB 읽기가 실패하면 새 토큰은 전해지지 않고 옛 토큰은
이미 바뀐 것이라, 다시 시도한 사용자가 로그아웃된다(`renew-session.ts`).

클라이언트 인터셉터(`apps/web/src/app/trpc.ts`)는 동시 401이 refresh를 한 번만 내보내도록
single-flight로 묶고, `auth.refresh/login/signup` 경로는 제외(재귀·오작동 방지)한다. SSR은
쿠키를 브라우저로 되돌릴 수 없어 refresh하지 않고 beforeLoad가 로그인 리다이렉트로 처리한다.

## 현재 인증 사용자 확인 — auth.getCurrentUser

`auth.getCurrentUser`는 로그인 상태와 사용자 정보를 한 번에 조회한다. 익명은
`200 { user: null }`, 유효한 인증은 `200 { user }`, 무효한 자격증명은 `401`이다.
세션 확인 뒤 프로필을 따로 요청하는 폭포수를 추가하지 않는다. 기존 `user.me`를 대체하며
웹과 네이티브 클라이언트는 새 경로를 사용해야 한다.

- `sessionProcedure`가 자격증명 부재와 무효를 구분한다. 리프레시 쿠키만 남은 요청도
  401로 보내 기존 브라우저 토큰 갱신 경로를 유지한다.
- `auth.*` 경로지만 refresh 제외 대상은 login/signup/refresh뿐이다.
  `auth.getCurrentUser`의 401은 기존처럼 갱신 후 한 번 재요청한다(브라우저).
- 사용자 조회 구현은 user 모듈에 유지한다. `trpc/router.ts`가 `findUserById`를
  인증 라우터에 주입하므로 auth → user 직접 import는 없다.
- 공유 응답 계약은 `packages/shared/src/auth.ts`의 `currentUserResponseSchema`와
  그 파생 타입 `CurrentUserResponse`다.

라우터가 만든 인증 서버 캐시(`entities/auth/server-cache.ts`)를 게이트와 UI가 공유한다.
`beforeLoad`는 `context.auth.resolveUser()`로 조회하고 로그인 필수/비로그인 전용 페이지의
리다이렉트를 결정한다. 화면은 `useAuthServerQueries`의 DB live query로 읽는다.

내부 Query의 staleTime은 15분, gcTime은 30분이다. `resolveUser`는 캐시를 우선 사용하고
stale이면 백그라운드 재검증한다. 익명도 `{ id: 'current', user: null }` 행으로 캐시하며,
SSR에서 인증 행과 갱신 시각을 전달해 브라우저가 추가 조회 없이 복원한다.

## 데이터 페칭 전략

### 3계층 구조

| 계층 | 위치 | 기준 | 비고 |
|------|------|------|------|
| 1층 (SSR 동기) | loader에서 await | 이 데이터 없이 화면 레이아웃을 그릴 수 없음 | 네비게이션 블로킹 감수 |
| 2층 (SSR 비동기) | loader에서 promise 반환 | 화면은 그릴 수 있지만 빨리 보여주면 좋음 | Suspense로 품 |
| 3층 (클라이언트 전용) | 컴포넌트에서 React Query | 대부분의 데이터 | 서버 부하 제로 |

### 판단 기준

```
이 데이터 없이 화면 레이아웃을 그릴 수 있는가?
  → YES → 컴포넌트에서 React Query로 (로더 안 탐)
  → NO  → 이 데이터를 기다리는 동안 스켈레톤이라도 보여줄 수 있는가?
            → YES → loader에서 promise로 내려주고 Suspense
            → NO  → loader에서 await (네비게이션 블로킹 감수)
```

### 로더 성능 주의사항

- beforeLoad는 라우트 트리 상위부터 순차 실행
- 모든 beforeLoad 완료 후, 매칭된 라우트들의 loader가 병렬 실행
- 모든 loader 완료 후 컴포넌트 렌더
- **loader에 API 호출이 많으면 네비게이션이 블로킹되어 빈 화면이 길어짐**
- loader에는 화면 구성에 필수적인 최소한의 데이터만, 나머지는 컴포넌트에서 React Query로

## 인증 데이터 흐름과 캐시 갱신

게이트/UI → 인증 서버 캐시 → `getCurrentUser` transport →
`rpc.auth.getCurrentUser.query()` → BFF 세션 검증·사용자 조회 순서로 동작한다.
화면은 tRPC나 QueryClient를 직접 호출하지 않는다.

- 로그인·회원가입: 업무 명령이 응답의 사용자로 인증 행을 갱신한다.
- 로그아웃·세션 상실: 진행 중인 이전 요청을 취소하고 인증 행을 null로 바꾸며 사용자 데이터를 정리한다.
- 사용자 변경: 이전 사용자의 업무 데이터를 정리한다.
- 서버 캐시로 전달된 네트워크 오류는 익명 값으로 바꾸지 않고 호출자에게 전달한다.

상세 수명·SSR·UI 경계는 [web-cache-policy.md](conventions/web-cache-policy.md)를 따른다.

## tRPC 전송 / HTTP 캐시 정책

### 이중 인증 (쿠키 + 헤더)

- BFF는 **액세스 토큰**을 두 경로로 받는다: `Authorization: Bearer <jwt>` 헤더(우선), httpOnly 액세스 쿠키(폴백)
- 로그인/회원가입 응답은 Set-Cookie(웹용)를 내려주고, `X-Client: native` 요청에만 body의 `accessToken`/`refreshToken`(네이티브 브릿지용)을 함께 싣는다(T051)
- tRPC 컨텍스트가 요청마다 액세스 JWT를 검증하고 세션 라이브니스(`sid`)를 확인해 `ctx.userId`를 채운다 — 유저 프로필 조회는 안 탄다

### 노배치가 기본

- tRPC의 HTTP 캐시 문제는 배칭에서 온다: 여러 쿼리가 한 URL로 합쳐져 캐시 키가 불안정해짐
- 클라이언트는 `httpBatchLink` 대신 `httpLink`를 기본으로 사용 → 쿼리가 GET + 단일 경로 URL로 나가 URL이 그대로 캐시 키가 된다
- 배칭이 꼭 필요한 곳이 생기면 `splitLink`로 명시적으로만 허용

### 캐시 정책 (서버가 경로 기준으로 강제)

| 네임스페이스 | 용도 | Cache-Control |
|--------------|------|---------------|
| `pub.*` | 유저와 무관한 공개 데이터 | `public, max-age, s-maxage, stale-while-revalidate` |
| `auth.*`, `task.*` 등 나머지 | 프라이빗 (유저 데이터, 인증) | `private, no-store` |

- 규칙: `pub.*` 프로시저는 `ctx.user`를 절대 참조하지 않는다 (공유 캐시 오염 방지)
- 뮤테이션, 에러 응답, `pub.*` 외 경로가 섞인 배치 요청은 전부 `no-store`
- 경로별 TTL 오버라이드는 `apps/bff/src/trpc/cache.ts`에서 관리

### 프로시저 3층 (인증 강제 수준)

프로시저는 **인증을 얼마나 강제하는가**로 세 층이다(`apps/bff/src/trpc/init.ts`). 이름은
프로시저가 *하는 일*(인증 동작)을 가리킨다 — private 캐시는 위 네임스페이스 규칙이 따로
정하므로 이름에 넣지 않는다.

| 프로시저 | 인증 | userId | 미인증 응답 | 캐시 | 용도 |
|----------|------|--------|-------------|------|------|
| `publicProcedure` | 없음(가드 없음) | `null` 허용 | — | `pub.*`면 public, 아니면 private | 공개 리드(`pub.*`) · auth 확립 뮤테이션(login/signup/refresh) |
| `sessionProcedure` | **선택** | `null` 허용 | 익명 → 통과(200), 무효 자격증명 → 401 | private | 세션 프로브(누구냐를 강제 없이 물음) |
| `protectedProcedure` | 필수 | `string` 보장 | 미인증 → 401 | private | 유저 데이터/동작 |

**어떤 프로시저를 쓸지 — 판단 규칙**: "응답이 요청자에 따라 달라지는가?"

- 아니오(모두 동일) → `publicProcedure` + `pub.*` 네임스페이스(공유 캐시)
- 예, 그런데 **익명도 정상 상태** → `sessionProcedure`(private, 무효 자격증명은 401)
- 예, 그런데 **익명은 거부** → `protectedProcedure`

`sessionProcedure`는 "무효 자격증명(만료·폐기) → 401"을 미들웨어에서 거르고 익명은
`userId=null`로 통과시킨다. 그래서 리졸버의 `!ctx.userId`는 "무효"가 아니라 "익명"만 뜻하며,
익명을 401 에러가 아니라 200 + 빈 데이터로 돌릴 수 있다(예: `auth.getCurrentUser` → `{ user: null }`).
이는 게이트가 매 진입마다 부르는 세션 확인이 캐시·SSR dehydrate에 성공으로 남아 재요청이
폭주하지 않게 한다. 응답이 요청자에 따라 달라지므로 `sessionProcedure`는 절대 `pub.*`(공유
캐시)에 두지 않는다. 미래의 공유 태스크/프로젝트 뷰(`docs/task-sharing-architecture.md`)가
같은 자리다 — 익명은 공개 스냅샷, 로그인 협업자는 편집권한까지.

## 근거 출처

- TanStack Start 공식 문서 (authentication-overview.md, authentication.md, middleware.md, server-functions.md)
- React Query 공식 문서 (ensureQueryData, invalidateQueries, removeQueries 동작)
- tRPC + React Query 통합 (@trpc/react-query 공식 가이드)
