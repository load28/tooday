# T244 — PR마다 운영 이미지를 만들어 켜 본다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-22
- 완료: 2026-12-22

## 배경

PR 검사(`test.yml`, `security.yml`, `secrets.yml`)에는 이미지를 만들거나 웹을 빌드하는 단계가 없다. `images.yml`은 AWS 변수가 없어
늘 건너뛰고, main 뒤에 도는 Pages 빌드는 `DEPLOY_TARGET=github-pages`라 운영 산출물이 아니다. 그래서 이미지에서만 깨지는 것을 아무도 모른다.

- **웹의 진입점이 조용히 빠진다.** TanStack Start의 `src/start.ts`와 `src/server.ts`는 없어도 되는 파일이다(start-plugin-core 1.173.0
  `planning.ts`의 `required: false`). 이름이 바뀌거나 규칙이 달라지면 빌드는 성공하고 문서의 CSP나 `ssr_route_failed` 로그만 사라진다.
  T243이 한계로 적어 둔 곳이다.
- **BFF는 켜야 드러난다.** `apps/bff/Dockerfile`은 `--production --filter '@tooday/bff'`로 설치한 폴더 셋만 옮기고, Bun은 소스를 그대로 실행한다.
  빠진 파일이나 `devDependencies`에 적은 런타임 의존은 빌드와 테스트(전체 설치)에서는 통과하고 이미지에서만 죽는다.
- **Dockerfile에만 있는 값**(`NITRO_PRESET`, 실행 사용자, 기본 명령)은 테스트가 보지 못한다.

83회차 아키텍처 설계가 정했다. 같은 회차의 T245(요청 id의 UUID 계약)와 동시에 진행했다.

## 작업 내용

목적 하나: PR마다 배포할 두 이미지를 만들고, 배포 순서대로 켜서 응답을 확인한다.

1. `.github/workflows/test.yml`: `images` job. `test` job의 PostgreSQL·Redis를 YAML 앵커로 함께 쓴다
   ([GitHub 문서](https://docs.github.com/en/actions/reference/workflows-and-actions/reusing-workflow-configurations)). 서비스 컨테이너는 job마다 따로 뜬다.
2. `scripts/ci/check-production-images.ts <BFF 이미지> <웹 이미지>`: 일곱 단계를 차례로 한다. 앞 단계가 실패하면 뒤는 하지 않는다.

   | 순서 | 하는 일 | 통과 기준 |
   | --- | --- | --- |
   | 1 | BFF 이미지로 `bun src/migrate.ts` | 종료 코드 0 |
   | 2 | BFF를 기본 명령으로 켠다 | `/ready`가 200 |
   | 3 | 웹을 켠다 | `/robots.txt`가 200이고 공통 보안 헤더가 소스와 같다 |
   | 4 | `/login`을 연다 | 200, 공통 보안 헤더와 CSP가 소스와 같고 모든 스크립트가 그 nonce를 단다 |
   | 5 | BFF에 SIGTERM을 보낸다 | 종료 코드 0 |
   | 6 | `/login`을 다시 연다 | 500, 오류 문서도 4와 같은 헤더와 CSP |
   | 7 | 웹에 SIGTERM을 보내고 로그를 읽는다 | 종료 코드 0, `ssr_route_failed`가 한 줄이고 `failedRouteId`가 `/_public` |

3. `scripts/ci/production-images.ts`: 응답과 로그를 판단하는 함수와 컨테이너를 켜는 값. 기대하는 헤더와 CSP는 웹의 `security-headers.ts`로 만든다.
   정책의 내용은 `security-headers.test.ts`가 지키고, 여기서는 이미지가 소스가 정한 것을 내보내는지만 본다.
4. `scripts/ci/production-images.test.ts`: 판단 함수와 연결. 연결은 네 가지다. 만든 이미지의 이름이 검사에 그대로 넘어가는지, 저장소의 모든 Dockerfile을 만드는지,
   `images.yml`이 다른 입력 없이 같은 Dockerfile을 만드는지, 컨테이너를 켜는 값(사용자, 읽기 전용 루트, 권한, 포트, 준비 확인 경로, 종료 유예 시간, 마이그레이션 명령)이
   `deploy/k8s/base`와 같은지 본다.
5. `.github/pr-tool-steps.yml`, `scripts/ci/check-pr-workflow-keys.test.ts`, `docs/operations/deployment.md`: 늘어난 job에 맞췄다.

켜는 방법:

- 이름이 틀렸을 때 Docker Hub의 다른 이미지를 받지 않도록 `--pull never`로 켠다
  ([docker container run](https://docs.docker.com/reference/cli/docker/container/run/)).
- `BFF_JWT_SECRET`과 `BFF_EMAIL_HASH_SECRET`은 실행할 때 만들고, `--env 이름`으로 넘겨 명령과 로그에 값을 남기지 않는다.
- `NODE_ENV`는 이미지가 정한 값을 쓴다.
- 실패하면 켠 컨테이너마다 상태와 로그 전체를 찍는다. HTML 본문은 찍지 않는다.

고르지 않은 대안:

- `vite build`만 돌리기: 조용히 빠지는 진입점과 Dockerfile에만 있는 값을 보지 못한다.
- 진입점 파일이 있는지만 검사하기: Start의 규칙이 바뀐 것을 잡지 못한다.
- `images.yml`을 PR에서도 돌리기: PR 워크플로가 금지하는 `if`·`strategy`를 쓰고(T219) AWS 권한이 섞인다.
- BFF는 빌드만 하기: 위 배경의 이유로 켜야 드러난다.
- 웹만 켜고 500만 보기: 화면이 언제나 500인 이미지도 통과한다. 4가 6보다 먼저인 이유다.
- 가입하고 로그인한 화면까지 보기: BFF 모듈은 모두 정적 import라 켤 때 다 읽힌다. 기능은 bff 테스트가 실제 PostgreSQL·Redis로 본다.
- `test` job에 이어 붙이기: 테스트가 실패하면 이미지 결과를 볼 수 없고, 가장 느린 job이 더 길어진다.

### 한계

- 여기서 켠 이미지와 ECR에 올라가는 이미지는 같은 Dockerfile의 다른 빌드다. `images.yml`은 AWS 변수가 생길 때까지 건너뛴다.
- 브라우저를 켜지 않는다. 하이드레이션, 스크립트의 내용, 로그인한 화면은 보지 않는다.
- 공통 보안 헤더는 `routeRules`가 화면, 리다이렉트, 404, 정적 파일에 모두 건다. 그래서 `start.ts` 미들웨어가 같은 헤더를 걸지 않게 돼도 응답이 그대로이고 이 검사도 통과한다(작업 로그).
- `/ready`는 DB만 본다. Redis 동작은 bff 테스트가 본다.
- RDS·ElastiCache의 TLS 연결, 메모리 제한, seccomp은 매니페스트와 맞추지 않는다.
- 빨간 검사가 머지를 막지는 않는다. main에 필수 검사가 켜져 있지 않다([ci-steps.md](../conventions/ci-steps.md#보지-않는-것)).
- `# syntax=docker/dockerfile:1`은 태그로만 정해진다.

## 완료 기준

- [x] PR의 CI에서 `images` job이 초록이고 일곱 단계의 결과가 한 줄씩 남는다
- [x] 만든 비밀값이 로그에 없다
- [x] 이미지, 스크립트, 연결을 바꾼 변이가 CI를 실패시킨다(작업 로그)

CI의 모든 job이 초록인지는 PR 체크에서 확인한다. 머지 조건이다.

## 대화 기록

> **사용자**: 주간한도 85프로까지 회차를 계속해라
>
> **Claude(개발)**: T244 설계 동의합니다. 바로 구현을 시작합니다.
>
> 저장소 코드로 확인한 것은 BFF 필수 환경 변수, `/ready`와 종료 순서, 웹의 `ssr_route_failed` 줄, PR 단계 표의 규칙입니다. 노트와 맞았습니다.
>
> 구현에서 노트보다 조금 넓히는 곳이 둘 있습니다.
> - **`images.yml` 연결 테스트:** 금지할 키를 고르지 않고, 올리기·캐시를 뺀 나머지 입력 전체를 비교합니다. 새 빌드 입력이 생기면 이름과 상관없이 실패합니다.
> - **매니페스트 연결 테스트:** 컨테이너 제한에 더해 준비 확인 경로(`/ready`, `/robots.txt`), 종료 유예 시간, 마이그레이션 명령도 `deploy/k8s/base`와 비교합니다.
>
> 이미지가 실제로 켜지는지는 여기서 볼 수 없어 첫 CI에서 확인합니다.

> **Claude(코디네이터, 아키텍처 대조 전달)**: #261 아키텍처 대조 결과를 중계합니다. 근거는 PR 코멘트 https://github.com/load28/tooday/pull/261#issuecomment-7942772572 에 있습니다. 넓힌 두 곳은 동의했습니다. 요청은 두 가지입니다.
>
> 1. 웹 종료 코드: 지금은 출력만 하고 판단하지 않습니다. BFF처럼 0이 아니면 실패하게 하고, 웹 CMD를 셸 형식으로 바꾼 변이를 더합니다.
> 2. 살아남은 변이(start.ts 공통 헤더): h3 2.0.8 원문으로는 routeRules가 리다이렉트와 404에도 같은 헤더를 건다는 판단입니다. 그러면 지금 한계 문장이 틀립니다. 변이를 적용한 이미지에 `/`와 없는 주소를 불러 실측합니다.
>
> 실측 뒤의 처리는 제가 이렇게 정합니다. 헤더가 있으면 단계를 더하지 않고 한계 문장만 사실대로 고칩니다. 겹친 미들웨어 정리는 다음 후보로 둡니다. 헤더가 없으면 `/`를 여는 단계를 이 PR에 더합니다.
>
> [중략]

> **Claude(코디네이터, 리뷰 전달)**: #261 리뷰 결과를 중계합니다(PR 코멘트 https://github.com/load28/tooday/pull/261#issuecomment-7942859784). 앞서 전한 두 가지에 더해 새로 나온 것은 둘입니다.
>
> - R1(필수): 웹 종료 코드. 아키텍처 요청 1과 같습니다. 가짜 도커로 137이 통과하는 것을 재현했습니다.
> - R2(필수, 새로): 컨테이너 쪽 runAsUser·runAsGroup·privileged나 Job의 args를 바꿔도 매니페스트 연결 테스트가 통과합니다. securityContext를 전체 비교하고 Job의 args까지 봅니다.
> - R3(필수): 살아남은 변이의 이유. 앞서 정한 대로 실측하고, `/`와 404에 헤더가 있으면 한계 문장만, 없으면 단계를 더합니다.
> - S1(권장, 새로): images.yml에 두 번째 빌드 단계를 더하거나 태그의 앱 이름을 고정해도 통과합니다. "PR에서 켠 것과 배포할 것이 같은 이미지인가"를 지키는 이 테스트의 목적 안이라 함께 반영하세요.
>
> [중략]

## 작업 로그

- 2026-12-22: 첫 CI에서 일곱 단계가 모두 통과했다(실행 51005184003). job 전체 58초, BFF 빌드 8초, 웹 빌드 15초, 켜 보기 8초다.
  BFF는 SIGTERM 뒤 5.1초(drain 5초)에 0으로, 웹도 0으로 끝났다. 공통 보안 헤더는 미들웨어와 `routeRules`가 함께 걸어도 한 번만 나온다.
- 2026-12-22: 이미지와 스크립트를 바꾼 변이 22개를 CI 임시 커밋으로 두 번 쟀다(실행 51005597342, 51006248148). 바꾸지 않은 상태는 통과했고, 21개를 잡았다.
  실패한 로그까지 만든 비밀값과 같은 모양(64자 16진수)은 0줄이고, 남은 컨테이너도 0개다.

  | 잡은 단계 | 변이 |
  | --- | --- |
  | 1 | BFF 이미지에서 `packages/shared/node_modules` 빼기, `kysely`를 `devDependencies`로, PostgreSQL 끄기, 틀린 이미지 이름 |
  | 2 | `valibot`을 `devDependencies`로, 이미지에 옮기지 않은 폴더를 import, 마이그레이션 단계 빼기 |
  | 3 | `routeRules` 빼기, `NITRO_PRESET` 빼기, 웹이 `/app`에 쓰기 |
  | 4 | `start.ts` 이름 바꾸기, `requestMiddleware: []`, `ssr.nonce` 빼기, `BFF_PUBLIC_URL`을 읽지 않기, `BFF_INTERNAL_URL`을 읽지 않기, 화면이 언제나 500 |
  | 5 | BFF 기본 명령을 셸 형식으로, 셸이 남는 명령(`; true`)으로, SIGTERM 처리 빼기 |
  | 7 | `server.ts` 이름 바꾸기, `logRouteFailure` 호출 빼기 |

  `valibot`은 마이그레이션이 쓰지 않아 1이 아니라 2에서 잡혔다. 셸 형식 명령은 두 가지 모두 SIGTERM이 Bun에 닿지 않아 40초 뒤 강제 종료됐다(종료 코드 137).
  살아남은 것은 `start.ts` 미들웨어가 공통 헤더를 걸지 않게 한 변이다. 처음에는 검사가 리다이렉트와 404를 열지 않아서라고 봤지만, 아래 실측에서 틀린 것으로 나왔다.
  대조군으로 4를 빼고 화면을 언제나 500으로 만들면 통과한다. 4가 필요한 근거다.
- 2026-12-22: 워크플로, 표, `images.yml`, 매니페스트, 판단 함수를 바꾼 변이 46개를 로컬에서 쟀다. 모두 `production-images.test.ts`, "PR check steps", "PR workflow keys" 가운데 하나 이상이 잡았다.
  빌드 단계를 빼거나 바꾸면서 표를 함께 고친 넷도 `production-images.test.ts`가 잡았다.
- 2026-12-22: 이미지가 켜지다 죽은 경우 오류 한 줄에 "이유는 아래 컨테이너 로그에 있다"와 강제 종료 여부를 더했다. 이유(`Cannot find package 'valibot'` 등)는 로그에만 나온다.
- 2026-12-22: 아키텍처 대조를 받아 웹의 종료 코드도 0이어야 통과하게 했다. 전에는 찍기만 해서, 웹의 기본 명령이 셸 형식이면 30초 뒤 강제 종료돼도 통과했다.
  셸 형식과 셸이 남는 명령(`; true`) 두 변이를 CI 임시 커밋으로 재니 모두 7에서 종료 코드 137로 잡혔다(실행 51008083744).
- 2026-12-22: 살아남은 변이의 이유를 같은 실행에서 쟀다. 익명으로 `/`(307), 없는 주소(404), `/assets/` 아래 없는 파일(404), `/login`(200)을 불러 공통 보안 헤더 네 개를 셌다.

  | 이미지 | `/` | 없는 주소 | 없는 정적 파일 | `/login` |
  | --- | --- | --- | --- | --- |
  | 바꾸지 않음 | 있다 | 있다 | 있다 | 있다 |
  | 미들웨어가 공통 헤더를 걸지 않음 | 있다 | 있다 | 있다 | 있다 |
  | `routeRules` 없음 | 있다 | 있다 | 없다 | 있다 |
  | 둘 다 없음 | 없다 | 없다 | 없다 | 없다 |

  있을 때는 언제나 한 번만 나온다. `routeRules`만으로 모든 응답에 헤더가 걸리므로 리다이렉트를 여는 단계를 더해도 이 변이는 잡히지 않는다. 단계를 더하지 않았다.
  "`routeRules` 헤더는 Start가 직접 만든 Response에는 실리지 않는다"는 `start.ts`의 주석은 지금 버전과 맞지 않는다. 앱 코드는 이 태스크에서 바꾸지 않는다.
- 2026-12-22: 리뷰를 받아 매니페스트와 `images.yml`의 연결 테스트를 전체 비교로 바꿨다. 전에는 아는 키만 골라 봐서, 컨테이너의 `securityContext`가 Pod의 사용자를 덮거나
  `privileged`, Job의 `args`, 두 번째 빌드 단계가 더해져도 통과했다. 컨테이너의 값이 Pod의 값을 덮는다
  ([Kubernetes 문서](https://kubernetes.io/docs/tasks/configure-pod-container/security-context/#set-the-security-context-for-a-container)).
  컨테이너는 첫째가 아니라 이미지 이름으로 찾고, `workingDir`과 볼륨도 함께 본다. 리뷰가 찾은 여섯과 새로 더한 넷을 합쳐 로컬 변이 56개를 다시 쟀고 모두 잡았다.
