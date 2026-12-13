# T163 — BFF 런타임과 CI의 Bun을 보안 수정이 들어간 1.4.5로 올린다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-13
- 완료: 2026-12-13

## 배경

BFF는 `Bun.serve`(`apps/bff/src/index.ts`)가 모든 HTTP 요청을 직접 해석한다. 그런데 Bun 버전이 1.3.13으로 고정돼 있다.

- `apps/bff/Dockerfile`·`apps/web/Dockerfile`: `ARG BUN_VERSION=1.3.13`
- `.github/workflows/test.yml`(2곳)·`security.yml`·`deploy-pages.yml`: `bun-version: 1.3.13`
- 루트 `package.json`: `packageManager: bun@1.3.13`

1.3.13 뒤에 나온 공식 보안 수정이 빠져 있다.

- Bun 1.3.14 Security: "Fixed: HTTP request smuggling attack vector" (https://bun.com/blog/bun-v1.3.14).
- Bun 1.4.5(2026-11-19): "This is a security release. It updates lsquic, c-ares, SQLite, llhttp and BoringSSL."
  "This release includes security fixes for HTTP/3, TLS and DNS." (https://bun.com/blog/bun-v1.4.5).
- GHSA-cf8x-9m69-3gg3(HTTP/3 QPACK)는 1.3.14 이상 1.4.4 미만에 해당한다. 그래서 1.3.14~1.4.3에서 멈추면 안 된다.
- `@types/bun`은 이미 `^1.4.5`라 타입과 런타임 버전이 어긋나 있다.

근거는 보안 검토(라이브러리 관점)의 1순위 지적이다.

## 작업 내용

모든 Bun 버전 선언을 1.4.5로 바꾼다. 앱 코드는 바꾸지 않는다.

- `apps/bff/Dockerfile`·`apps/web/Dockerfile`: `ARG BUN_VERSION=1.4.5`
- `.github/workflows/test.yml`(2곳)·`security.yml`·`deploy-pages.yml`: `bun-version: 1.4.5`
- 루트 `package.json`: `packageManager: bun@1.4.5`

1.4 동작 변경 점검(https://bun.com/blog/bun-v1.4): Bun.YAML/TOML, bun:ffi, `res.writeHeader`, `.xml` import,
`bun test --parallel`을 쓰지 않는다. `bunfig.toml`은 `linker = "isolated"` 한 줄이다. `bun.lock`(lockfileVersion 1)은
그대로 읽힌다. bun:sqlite를 쓰지 않아 1.4.5의 SQLite 변경은 해당 없다.

기각한 대안: 1.3.14로만 올리기(GHSA-cf8x-9m69-3gg3 범위에 들어간다).

바뀌지 않는 것: 앱 코드, `bun.lock`, `engines.bun`(`>=1.3.0`, 호환 하한), 웹 런타임 Node 24, setup-bun 액션 SHA,
`docs/security/incident-response.md`("CI와 같은 bun 버전" 문장은 그대로 맞다).

## 확인 못 한 것

- 로컬 검증은 Bun 1.4.4로만 했다. 이 환경에서는 1.4.5 바이너리를 받을 수 없다. 1.4.5 검증은 PR CI에 맡긴다.
- Docker 이미지 빌드는 PR에서 돌지 않는다(`images.yml`은 main push만). 머지 뒤 images 워크플로가 1.4.5 이미지를 빌드하는지 확인한다.
- 운영 연결에서만 드러나는 위험 두 가지(추정). CI는 평문 PostgreSQL·Redis라 잡지 못한다. 머지 뒤 첫 배포에서 BFF 기동과 DB·Redis 연결을 확인한다.
  - BFF는 Bun `RedisClient`를 쓴다(`apps/bff/src/platform/redis/client.ts`). 1.3.14에서 "`RedisClient` TLS connections now
    properly verify hostnames against the server certificate"가 들어갔다. `REDIS_URL`의 호스트가 인증서 이름과 맞아야 한다.
  - BFF 이미지는 `NODE_EXTRA_CA_CERTS`로 RDS global bundle을 믿는다. 1.4.5는 "Custom root certificates are validated more
    strictly, so some legacy ones are rejected"다.

## 완료 기준

- [x] 저장소의 Bun 버전 선언 7곳이 모두 1.4.5다(`docs/tasks` 옛 기록 제외, grep으로 1.3.13 0건)
- [x] frozen install, typecheck, `biome check`, lint:deps, bff 전체(skip 0), web·shared·design-guide 테스트 통과
- [x] 이미지와 같은 `bun install --frozen-lockfile --production --ignore-scripts --filter '@tooday/bff'` 통과
- [x] PR CI가 1.4.5로 모두 통과
- [ ] 머지 뒤 images 워크플로 성공, 첫 배포에서 BFF 기동과 DB·Redis TLS 연결 확인

## 대화 기록

> **사용자**: 이건 지금 서비스 릴리즈전 개발과정이고 요즘 보안이슈가 많아서 보안적으로 먼저 검토하면서 만들고싶다. 그래서 먼저 검토햐줬으면 한다. 작은거말고 일단 큰것만 있으면 하나말해봐
>
> [중략]
>
> **사용자**: 내가 만든 코드도 물론 보안적으로 검토하는 게 맞지만 요즘 가장 크게 대두되는 것은 사용하는 라이브러리에서 취약점이 나와 서비스가 보안 위험에 노출되는 것이다. 이러한 관점도 한번 확인해 보자.
>
> **Claude**: 라이브러리 쪽에서는 지금 쓰는 npm 패키지 중 알려진 취약점에 걸린 것이 없습니다. 가장 큰 빈틈은 BFF를 돌리는 Bun 런타임이 1.3.13에 묶여 있고, 그 뒤에 나온 보안 수정이 빠져 있다는 점입니다.
>
> [중략]
>
> **고치는 방향: 런타임과 베이스 이미지도 의존성처럼 관리**
> - Bun을 1.4.5 이상으로 올리시길 권합니다. 1.3.14~1.4.3에는 HTTP/3 메모리 고갈 취약점(GHSA-cf8x-9m69-3gg3)이 있어서, 중간 버전에서 멈추면 안 됩니다. CI의 `bun-version` 4곳과 웹 빌드 이미지도 함께 올려야 합니다.
>
> [중략]
>
> **사용자**: 지금 조사한 내용도 회차 후보에 두자
>
> [중략]
>
> **사용자**: 회차를 2개만 더 진행해보자

## 작업 로그

- 2026-12-13: 아키텍처 설계(42회차). Bun 1.3.14·1.4.5 릴리스 노트와 1.4 동작 변경을 확인했다.
- 2026-12-13: 구현. 버전 선언 7곳을 1.4.5로 바꿨다. 로컬 Bun 1.4.4로 검증했다: frozen install, typecheck, `biome check`,
  lint:deps 통과, bff 640 pass / 0 skip / 0 fail(PG16·Redis 로컬, 전용 테스트 DB), web 189·shared 21 pass, design-guide·web
  GitHub Pages 빌드 성공, `bun audit --prod --audit-level=high` 0건, 이미지와 같은 bff 운영 의존성 설치 성공.
- 2026-12-13: PR CI가 Bun 1.4.5로 4개 잡 모두 통과했다(bff 640 pass / 0 skip). 아키텍처 대조에 따라 문서 경로를 `docs/security/incident-response.md`로 고쳤다.
