# T211 — ALB 요청 검증 검사를 렌더한 production 매니페스트로 돌린다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-19
- 완료: 2026-12-19

## 배경

`scripts/ci/check-alb-request-validation.ts`(T196·T199)는 소스 `deploy/k8s/overlays/production/ingress.yaml`만 읽었다.
Argo CD가 적용하는 것은 `kustomize build deploy/k8s/overlays/production`의 결과다(`deploy/argocd/production.yaml`은 `spec.source`에 `path`만 주고
`kustomize` 설정이 없다. 전제는 "한계" 첫 줄). T196 문서 "검사 범위"는 이 차이를 한계로 적었다: "kustomize 오버레이 패치로 이 주석을 덮는 경우는 보지 않는다."

66회차 아키텍처 실측(kustomize 5.7.0, CI·Argo CD v3.2.1과 같은 버전)으로 이 한계가 실제로 열려 있음을 확인했다.

- E1: production `kustomization.yaml`에 Ingress `tooday` 패치(`op: replace`로 `load-balancer-attributes`를
  `idle_timeout.timeout_seconds=60`으로)를 더하면, 옛 검사(소스 읽기)는 통과(exit 0)하고 렌더 결과의 값은 `idle_timeout.timeout_seconds=60` 하나다.
  strictest·drop_invalid·access_logs 셋 다 빠진 값이 적용된다.
- E2·E3: 소스에 같은 주석 키를 두 줄 두면 kustomize build는 오류 없이 뒤 값 하나만 낸다. 나쁜 값이 뒤면 렌더 결과가 나쁘고(E2),
  좋은 값이 뒤면 렌더 결과가 좋다(E3).

T209가 같은 렌더 결과로 BFF 종료 예산을 검사하므로(kustomize 5.7.0 sha256 확인 설치, 근거는 T209 문서 1절), 렌더 읽기를 공유한다.
66회차 아키텍처 노트 "PR 2 — T211" 절이 설계다(시간 관계 후보 2단계: 렌더 입력 + 파서 공유).

## 작업 내용

### 1. 렌더 결과 읽기: `scripts/ci/rendered-manifest.ts`

`check-bff-shutdown-budget.ts`의 `fields`·`metadataOf`·`readResources`와 인자 읽기를 옮겼다. 동작은 그대로다(YAML 파싱, 문서 하나면 배열로,
객체만 남김, 읽지 못하면 "YAML로 읽을 수 없다", 인자가 없으면 `::error::` 한 줄 + exit 1). 예산 검사는 이 모듈을 import하고,
예산 검사 테스트 파일은 고치지 않았다.

### 2. 주석 값 읽기: `scripts/ci/alb-annotation.ts`

ALB 검사에 있던 `trimSpaceLikeGo`·`splitLikeController`와 첫 `=`에서 나누기를 옮겼다. 규칙은 바꾸지 않았다 — 컨트롤러 `pkg/annotations/parser.go`
`splitKeyValuePairs`·`ParseStringMapAnnotation`과 같은 규칙이고 근거는 T196·T199 문서 그대로다.
`parseStringMap`은 항목(순서대로 키·값), 형식 오류 항목(`=` 없음, 빈 키), 끝 쉼표 여부를 돌려준다. 같은 키 거부·필수 값 같은 정책은 검사 스크립트에 남긴다.
이 파서는 컨트롤러가 값을 읽는 방식만 맡는다(다음 단계의 idle_timeout·deregistration_delay 검사가 같은 파서를 쓴다).

### 3. 검사: `scripts/ci/check-alb-request-validation.ts <렌더 결과>`

1. 인자가 필수다. 기본 경로(`ingress.yaml`)를 없앴다.
2. 렌더 결과에 `IngressClass` 또는 `IngressClassParams`가 있으면 거부한다. 컨트롤러는 IngressClassParams의 `loadBalancerAttributes`를 주석보다
   우선한다(T196 문서, `pkg/ingress/model_build_load_balancer_attributes.go` `MergeStringMap(ingClassAttributes, ingGroupAttributes)`).
   렌더 결과만으로는 어느 Ingress에 걸리는지, 클러스터의 IngressClass가 그것을 참조하는지 확정할 수 없다. 확정할 수 없으면 거부하고 검사를 넓히는 변경을 먼저 요구한다(예산 검사와 같은 형태).
3. Ingress가 0개면 거부한다.
4. 렌더 결과의 모든 Ingress에 같은 규칙을 적용한다: 필수 세 쌍의 정확한 값, 비어 있지 않은 `access_logs.s3.bucket`, 형식 오류·끝 쉼표·같은 키 중복 거부.
   다른 ALB(그룹)를 만드는 Ingress면 그 ALB도 같은 속성이 필요하다. 같은 그룹이면 컨트롤러가 주석을 합치므로, 각자 만족하면 합친 값도 필수 값을 가진다.
   오류는 `Ingress <namespace>/<name>: <이유>` 형식이다(입력 파일이 임시 렌더라 사람이 소스를 찾게).
5. 소스 텍스트로 주석 키 줄 수를 세던 검사(T196 1번)를 없앴다. 그 검사는 소스를 Bun YAML 파서로 읽으면 같은 키의 앞 값이 숨는 문제 때문이었다.
   렌더 결과는 kustomize가 키 하나로 만든 값이고(E2·E3) Argo CD는 그 값을 적용하므로, 적용되는 값을 그대로 검사하면 된다.
   그래서 E3(좋은 값이 뒤인 중복)은 이제 통과한다 — 적용되는 값이 필수 값을 갖기 때문이다.

### 4. CI: `.github/workflows/test.yml` checks job

`Install kustomize` 뒤 `Render production overlay` 단계가 한 번 렌더해 `$RUNNER_TEMP/production.yaml`에 쓰고, 예산 검사와 ALB 검사가 같은 파일을 받는다.
`Install dependencies` 앞에 있던 `ALB request validation (ingress)` 단계는 지웠다. 새 테스트 세 파일은 `Rendered manifest · ALB request validation tests` 단계가 돌린다.
`rendered-manifest.test.ts`는 두 가지 구조를 고정한다: `scripts/ci`의 검사 코드에서 YAML 읽기는 `rendered-manifest.ts` 한 곳뿐이고,
checks job의 렌더는 한 번이며 두 검사가 렌더 단계 뒤에서 그 파일을 인자로 받는다.

### 5. 문서

`docs/operations/deployment.md` "필수 운영 설정" 표 아래 문단: 검사 대상이 렌더한 production overlay의 모든 Ingress라는 것, Ingress 0개와
IngressClass·IngressClassParams 거부. T196·T199 문서는 이력이라 고치지 않는다.

### 한계

- CI 렌더와 Argo CD가 적용하는 결과가 같다는 것은 전제이고, 검사하지 않는다. 같은 것은 Application `spec.source.kustomize`(`patches`·`commonAnnotations` 등)와
  `argocd-cm`의 `kustomize.buildOptions`가 비어 있을 때뿐이다(Argo CD v3.2.1 `docs/user-guide/kustomize.md` 35·39·177행). 지금은 비어 있다:
  `deploy/argocd/production.yaml`에 `spec.source.kustomize`가 없고, `deploy/terraform/addons.tf`의 Argo CD `helm_release`에 `values`가 없으며,
  차트 9.1.5(appVersion v3.2.1) `values.yaml`에 `kustomize` 키가 없어 `argocd-cm`에 `kustomize.buildOptions`가 생기지 않는다. 예를 들어 Application
  `commonAnnotations`로 `load-balancer-attributes`를 넣으면 적용 값은 바뀌는데 CI는 통과한다. 이 전제를 CI로 막는 것은 다음 후보다.
- 렌더 결과 밖은 보지 않는다: 클러스터에 따로 만든 IngressClassParams, 차트가 만든 IngressClass `alb`. 차트 기본은 빈 spec이라 참조하지 않는다(T196 근거).
- 실제 ALB에 값이 적용됐는지는 보지 않는다. 컨트롤러 조정이 실패하면 값이 바뀌지 않는다(T199 문서).
- `access_logs.s3.bucket`은 비어 있는지만 본다. 렌더 값이 자리표시자 `<ALB_ACCESS_LOG_BUCKET>`라 S3 버킷 이름 규칙을 검사할 수 없다(옛 검사도 같다).
  그래서 값이 이스케이프한 쉼표로 끝나 컨트롤러가 `…,`를 bucket 값으로 보내는 입력도 통과한다. AWS는 이 이름을 거부한다. 테스트 통과 행이 이 한계를 이름으로 고정한다.

### 기각한 대안

- 소스 텍스트 줄 세기를 남기기: 렌더 결과에는 같은 키가 두 번 나오지 않으므로 렌더 입력으로는 할 일이 없고, 소스를 따로 읽으면 읽기가 두 벌이 된다.
- 첫 Ingress만 검사: Ingress가 늘면 새 ALB가 필수 속성 없이 생길 수 있다.

## 완료 기준

- [x] `scripts/ci/alb-annotation.test.ts`(파서 단위 10행), `scripts/ci/check-alb-request-validation.test.ts`(검사를 프로세스로 실행 21행),
  `scripts/ci/rendered-manifest.test.ts`(구조 2행) 33 pass.
  - 파서: Unicode White_Space trim(U+0085는 떼고 U+FEFF·폭 0 문자는 남김), 첫 `=` 나누기, 같은 키 두 항목, `\,` 이스케이프, 쉼표 뒤 나머지에 `=` 없음,
    끝 쉼표, `=` 없는 항목·빈 키, 빈 값, YAML이 접은 여러 줄 값.
  - 검사 통과 3행: 지금 렌더 모양(Ingress 하나, 버킷 자리표시자, 다른 리소스), Ingress 둘 모두 만족, 이스케이프한 쉼표로 끝나는 값(bucket 이름 규칙을 보지 않는 한계를 고정).
  - 검사 거부 18행: 필수 세 쌍 각각 값 다름·없음, bucket 없음·빈 값·이스케이프한 공백, 주석 없음, 형식 오류, bucket 값 끝 쉼표, 같은 키 중복(뒤 값이 필수 값),
    `\,`로 필수 쌍 숨기기, Ingress 0개, Ingress 둘 중 앞·뒤 하나만 나쁨(이름이 메시지에), IngressClassParams·IngressClass, 깨진 YAML, 인자 없음.
  - 검사 테스트는 합성 렌더 결과만 쓴다. 저장소 매니페스트는 CI가 렌더 결과로만 검사한다(작업 로그 E2).
- [x] 예산 검사 테스트는 고치지 않고 49 pass.
- [x] 검사 변이 15개가 모두 1개 이상 실패한다(작업 로그).
- [x] E1이 CI에서 새 검사로 실패하고, E2는 실패, E3은 통과한다. 변이 커밋을 되돌린 뒤 `deploy/` diff가 main과 같다.
- [x] YAML 읽기 코드가 두 벌 남지 않는다(`rendered-manifest.test.ts`가 고정).

## 대화 기록

> **사용자**: 10개회차를 더 진행해보자

## 작업 로그

- 2026-12-19: 아키텍처 설계(66회차 PR 2)에 개발이 동의했다. 로컬 kustomize 설치 대신 E1~E3은 PR 브랜치에 변이 커밋을 올려 CI로 실측하기로 했다(코디네이터 결정, 아키텍처 동의).
- 2026-12-19: 구현. 테스트 33 pass, 예산 테스트 무수정 49 pass, biome check 통과, 새 파일과 두 검사 tsc(apps/bff tsconfig, strict) 통과.
- 2026-12-19: 검사 변이 15개 모두 실패(스크립트는 저장소 밖).

  | 변이 | 실패 수 |
  | --- | --- |
  | M1 첫 Ingress만 검사 | 1 |
  | M2 Ingress 0개 허용 | 1 |
  | M3 IngressClass 빼먹음 | 1 |
  | M4 IngressClassParams 빼먹음 | 1 |
  | M5 끝 쉼표 플래그 무시 | 1 |
  | M6 중복 검사 빼기 | 1 |
  | M7 파서 이스케이프 빼기 | 4 |
  | M8 쉼표마다 나눔(`=` 규칙 빼기) | 1 |
  | M9 `String.prototype.trim`으로 바꿈 | 1 |
  | M10 `=` 없는 항목 허용 | 3 |
  | M11 빈 키 허용 | 1 |
  | M12 예산 검사가 옛 YAML 읽기를 씀 | 1 |
  | M13 CI가 ALB 검사에 소스 경로를 줌 | 1 |
  | M14 CI가 검사마다 따로 렌더 | 1 |
  | M15 필수 값 하나 빠뜨림 | 2 |
- 2026-12-19: PR #224 첫 커밋 `6eda3a1` CI: `checks` job 성공. `kustomize.tar.gz: OK`·`v5.7.0`, 렌더 결과 검사 통과
  (`Ingress tooday/tooday의 ALB 속성에 … 있다`), 예산 검사도 같은 파일로 통과.
  https://github.com/load28/tooday/actions/runs/50421786976/job/155573636759
- 2026-12-19: 렌더부터 검사까지 끝까지 변이(PR 브랜치 변이 커밋, CI kustomize 5.7.0). 모두 되돌렸고 `deploy/` diff는 main과 같다.

  | 변이 | 커밋 | 바꾼 것 | 결과 |
  | --- | --- | --- | --- |
  | E1 | `c6029f5` | production `kustomization.yaml`에 Ingress `tooday` 패치(`op: replace`로 `load-balancer-attributes`를 `idle_timeout.timeout_seconds=60`으로) | 실패: 필수 세 쌍·bucket 네 줄 모두 없음. https://github.com/load28/tooday/actions/runs/50421955588/job/155574309946 |
  | E2 | `cc97cbe` | `ingress.yaml`에 같은 키를 둘째 줄로 더함(뒤 값 `idle_timeout.timeout_seconds=60`) | 실패: E1과 같은 네 줄(렌더는 뒤 값 하나). https://github.com/load28/tooday/actions/runs/50422245066/job/155575257734 |
  | E3 | `56d82e7` | 같은 키를 앞줄로 더함(뒤 값이 지금 값) | 통과: 렌더는 뒤 값 하나이고 그 값이 적용된다. https://github.com/load28/tooday/actions/runs/50422360714/job/155575607734 |

  - 옛 검사(main `ca4cd57`의 소스 읽기)는 E1에서 통과한다: 패치는 `kustomization.yaml`에만 있고 소스 `ingress.yaml`은 그대로라, 옛 스크립트를
    로컬에서 돌리면 exit 0이다(66회차 아키텍처 실측과 같다). E2·E3은 옛 검사가 키 줄 수(2줄)로 둘 다 실패시켰다. E3이 이제 통과하는 것은 3절 5번의 의도다.
  - 되돌리기 커밋: E1 `fefe16f`, E2 `b852aff`, E3 `92a3440`. E2 커밋을 올릴 때 E1을 되돌리는 커밋이 빠져 E2가 E1 위에 올라갔다(`cc97cbe`).
    곧바로 `fefe16f`로 E1을 되돌려 E2만 남긴 상태를 측정했다.
  - E2 첫 실행(`fefe16f`)은 ALB 검사 단계 전에 테스트 단계에서 멈췄다: "지금 렌더 모양" 테스트가 소스 `ingress.yaml`을 읽고 있어, 소스의 나쁜 뒤 값을
    테스트가 먼저 잡았다. https://github.com/load28/tooday/actions/runs/50422087535/job/155574735156
    저장소 매니페스트를 테스트와 CI 검사 두 곳에서 읽으면 이 PR의 원칙(적용되는 렌더 값을 한 곳에서 본다)과 어긋나므로, 그 테스트를 합성 렌더 결과로
    바꿨다(`76d410b`). 이후 E2를 다시 측정했다.
- 2026-12-19: 아키텍처 대조 반영. 이스케이프한 쉼표로 끝나는 값의 통과 행은 AWS가 거부할 bucket 값을 통과로 고정하므로, 동작은 두고 테스트 이름이 한계를 말하게 바꿨다. "한계"에 한 줄 더했다. 새 규칙은 만들지 않았다(다음 후보).
- 2026-12-19: 리뷰 반영(문서). CI 렌더 = Argo CD 적용 결과라는 전제와 "검사하지 않음"을 "한계" 첫 줄에, 배경의 `buildOptions`를 `spec.source`의 `kustomize` 설정으로 고쳤다(`buildOptions`는 `argocd-cm` 필드). 전제가 지금 성립하는 근거(Application·`addons.tf`·차트 9.1.5 `values.yaml`)는 직접 확인했다. deployment.md에도 같은 전제를 짧게 적었다.
