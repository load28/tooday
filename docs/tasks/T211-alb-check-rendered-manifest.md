# T211 — ALB 요청 검증 검사를 렌더한 production 매니페스트로 돌린다

- 상태: 진행중 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-19
- 완료: -

## 배경

`scripts/ci/check-alb-request-validation.ts`(T196·T199)는 소스 `deploy/k8s/overlays/production/ingress.yaml`만 읽었다.
Argo CD가 적용하는 것은 `kustomize build deploy/k8s/overlays/production`의 결과다(`deploy/argocd/production.yaml`은 `path`만 주고
`buildOptions`가 없다). T196 문서 "검사 범위"는 이 차이를 한계로 적었다: "kustomize 오버레이 패치로 이 주석을 덮는 경우는 보지 않는다."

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

- 렌더 결과 밖은 보지 않는다: 클러스터에 따로 만든 IngressClassParams, 차트가 만든 IngressClass `alb`. 차트 기본은 빈 spec이라 참조하지 않는다(T196 근거).
- 실제 ALB에 값이 적용됐는지는 보지 않는다. 컨트롤러 조정이 실패하면 값이 바뀌지 않는다(T199 문서).

### 기각한 대안

- 소스 텍스트 줄 세기를 남기기: 렌더 결과에는 같은 키가 두 번 나오지 않으므로 렌더 입력으로는 할 일이 없고, 소스를 따로 읽으면 읽기가 두 벌이 된다.
- 첫 Ingress만 검사: Ingress가 늘면 새 ALB가 필수 속성 없이 생길 수 있다.

## 완료 기준

- [ ] `scripts/ci/alb-annotation.test.ts`(파서 단위), `scripts/ci/check-alb-request-validation.test.ts`(검사를 프로세스로 실행),
  `scripts/ci/rendered-manifest.test.ts`(구조) 통과.
- [ ] 예산 검사 테스트는 고치지 않고 통과.
- [ ] 검사 변이가 모두 1개 이상 실패한다(작업 로그).
- [ ] E1이 CI에서 새 검사로 실패하고, E2는 실패, E3은 통과한다. 변이 커밋을 되돌린 뒤 diff가 남지 않는다.
- [ ] YAML 읽기 코드가 두 벌 남지 않는다.

## 대화 기록

> **사용자**: 10개회차를 더 진행해보자

## 작업 로그

- 2026-12-19: 아키텍처 설계(66회차 PR 2)에 개발이 동의했다. 로컬 kustomize 설치 대신 E1~E3은 PR 브랜치에 변이 커밋을 올려 CI로 실측하기로 했다(코디네이터 결정, 아키텍처 동의).
