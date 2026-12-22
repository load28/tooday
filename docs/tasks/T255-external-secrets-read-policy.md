# T255 — External Secrets의 AWS 권한을 두 비밀 읽기로 좁힌다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-22
- 완료: 2026-12-22

## 배경

External Secrets가 쓰는 AWS 역할의 정책을 `terraform-aws-modules/eks-pod-identity` 2.12.0의 기본값이 만든다(`deploy/terraform/main.tf`의 `external_secrets_identity`). 정책이 우리 코드에 보이지 않고, 필요한 것보다 넓다.

- 실제 정책에는 모든 키의 `kms:Decrypt`, 모든 자원의 `secretsmanager:ListSecrets`·`BatchGetSecretValue`와 `ssm:DescribeParameters`가 있다(87회차 CI 실행 51055151353의 계획에서 읽었다). KMS는 키 정책도 함께 보므로 이 권한만으로 모든 키가 풀리지는 않는다.
- 읽을 비밀을 빠뜨리거나 `*`로 넓혀도 `terraform test`가 모두 통과한다. T253이 살아남은 변이로 적었고 `docs/operations/deployment.md`도 CI가 보지 않는다고 적었다.
- 이 역할은 클러스터 안에서 두 비밀을 읽는 하나뿐인 AWS 역할이라 가장 좁아야 한다.

### External Secrets가 부르는 API

고정한 차트 3.0.0(태그 `helm-chart-3.0.0`, 커밋 `3384e87e0815`)이 까는 앱 v3.0.0(커밋 `64eaa86d7dbd`)의 `providers/v1/aws/secretsmanager/secretsmanager.go`를 읽었다.

| 우리 설정 | 부르는 길 | API |
| --- | --- | --- |
| `dataFrom.extract` | `GetSecretMap` → `GetSecret` → `fetch` → `constructSecretValue` | `GetSecretValue` 하나 |
| ClusterSecretStore의 상태 확인 | `Validate` | 자격 증명만 얻는다. Secrets Manager를 부르지 않는다 |

`DescribeSecret`은 읽을 때 `metadataPolicy: Fetch`에서만, `ListSecrets`와 `BatchGetSecretValue`는 `dataFrom.find`에서만, `GetResourcePolicy`는 `PushSecret`에서만 부른다. 우리는 셋 다 쓰지 않는다.
External Secrets 문서의 예시 정책은 모든 기능을 위한 것이라 이보다 넓다.

### AWS 문서

- [GetSecretValue](https://docs.aws.amazon.com/secretsmanager/latest/apireference/API_GetSecretValue.html): "Required permissions: `secretsmanager:GetSecretValue`. If the secret is encrypted using a customer-managed key instead of the AWS managed key `aws/secretsmanager`, then you also need `kms:Decrypt` permissions for that key." 우리 비밀은 `kms_key_id`가 없어 관리형 키를 쓴다.
- [EKS Pod Identity 역할](https://docs.aws.amazon.com/eks/latest/userguide/pod-id-role.html): 신뢰 정책은 `pods.eks.amazonaws.com`에 `sts:AssumeRole`과 `sts:TagSession`을 허용한다.

## 작업 내용

목적 하나: External Secrets의 역할이 할 수 있는 일을 두 비밀의 `GetSecretValue`로 좁히고, 그 정책 전체를 CI가 보게 한다.

1. `external-secrets.tf`(새): 네임스페이스와 ServiceAccount의 이름, 신뢰 정책, 읽기 정책, 역할, Pod Identity 연결.
2. `main.tf`: `module "external_secrets_identity"`를 지운다.
3. `addons.tf`: 이름 둘을 1에서 읽고, 릴리스가 정책과 연결을 기다린다.
4. `tests/external_secrets.tftest.hcl`(새): 정책의 문장 전체를 production overlay의 ExternalSecret이 읽는 비밀의 ARN과 비교한다. 정책이 붙는 역할, 신뢰 정책, 연결, 차트가 만드는 ServiceAccount도 본다.
   권한을 정하는 자원 다섯(역할, 정책, 연결, 비밀 둘)은 값이 있는 속성의 목록 전체를 비교한다. 역할의 `managed_policy_arns`처럼 권한을 바꾸는 인자를 하나씩 적지 않아도, 더해지면 실패한다.
   `target`에 역할과 정책을 적지 않는다. 릴리스의 `depends_on`에서 하나만 빠져도 그 자원이 만들어지지 않아 실패한다.
5. `tests/chart_versions.tftest.hcl`: 지운 모듈의 대역을 뺀다.
6. `docs/operations/deployment.md`: "External Secrets의 AWS 권한" 절.

| 안 | 판정 |
| --- | --- |
| **역할, 정책, 연결을 루트에 직접 쓴다** | **고름.** 우리가 적은 역할에 붙는 정책까지 `terraform test`가 본다(다른 자원으로 붙인 것은 한계에 있다). 모듈의 기본 정책이 다시 켜질 자리가 없다 |
| 모듈에 우리 정책 문서를 넘긴다(로그 수집기의 방식) | 모듈이 정책의 내용을 출력하지 않아, 다른 문서를 넘기거나 기본 정책을 함께 켜도 테스트가 모른다 |
| 모듈을 두고 `terraform test -json -verbose`를 읽는 스크립트 | 보이기는 하지만 넓은 권한이 그대로다 |
| 이름 앞부분(`tooday/*`)으로 허용 | 새 비밀이 말없이 열린다 |

비밀의 이름과 값, ExternalSecret, 차트 버전, 다른 두 역할(ALB 컨트롤러, 로그 수집기), 워크플로는 바꾸지 않는다.

### 설계와 다른 점

- 차트가 받는 값은 ServiceAccount의 이름만이 아니라 전체를 비교하고, `set` 계열이 비어 있는지도 본다. 이름만 보면 `create = false`나 `set`으로 덮은 이름을 놓친다. 다른 릴리스의 테스트도 `set`을 이렇게 본다.
- 신뢰 정책의 `Action`은 집합으로 비교한다. 공급자가 순서를 바꿔 적는다.
- overlay에만 비밀을 더하면 시안은 `Invalid index`로 끝났다. 모르는 이름을 그대로 비교에 넣어 우리 문구로 실패하게 했다.
- 권한을 정하는 자원마다 값이 있는 속성의 목록을 비교한다. 리뷰가 역할의 `managed_policy_arns`와 `inline_policy`로 넓은 정책을 붙여도 모든 테스트가 통과하는 것을 찾았고(R1), 연결의 `target_role_arn`, 역할의 `permissions_boundary`, 비밀의 `kms_key_id`도 같았다(S1). 원인은 자원의 일부 속성만 본 것이라, 다섯을 하나씩 `null`과 비교하지 않고 목록 하나로 막았다.
  대역이 만드는 계산된 속성(`unique_id` 등)도 목록에 들어 있다. 그래서 공급자에 계산된 속성이 늘거나 설명·태그를 더하면 권한과 상관없이 실패하고, 목록에 적어야 한다. 실패할 때 더해진 속성의 이름이 Diff로 나온다.

## 변이

CI 임시 커밋으로 main(33c4078)과 이 PR에서 하나씩 쟀고 되돌렸다(main은 실행 51067659733, 이 PR은 리뷰를 반영한 뒤의 실행 51072610422). 이 PR의 변이는 39개다. 바꾸지 않은 상태의 `terraform test`는 main 21개, 이 PR 22개 통과다. "재지 않음"은 main에서 재지 않은 것이다.

| 바꿈 | main의 `terraform test` | 이 PR의 `terraform test` |
| --- | --- | --- |
| 비밀 하나 빼기, 모든 비밀(`*`), ARN 뒤에 `*`, 모든 키의 `kms:Decrypt` 더하기 | 모두 통과 | 모두 실패 |
| 비밀을 만드는 권한 켜기(`external_secrets_create_permission`) | 통과 | 해당 없음 |
| `ListSecrets` 더하기, `secretsmanager:*` | 재지 않음 | 모두 실패 |
| 정책을 다른 역할에 붙이기, 신뢰를 EC2로 바꾸거나 EC2도 더하기, `TagSession` 빼기 | 재지 않음 | 모두 실패 |
| 연결의 네임스페이스나 ServiceAccount만, 차트의 네임스페이스나 ServiceAccount만 바꾸기 | 모두 통과 | 모두 실패 |
| 연결을 다른 역할에 잇기, 두 이름을 함께 바꾸기, 차트가 ServiceAccount를 만들지 않기, `set`으로 이름 덮기 | 재지 않음 | 모두 실패 |
| 역할에 `managed_policy_arns`, `inline_policy`, `permissions_boundary` 더하기 | 재지 않음 | 모두 실패 |
| 연결에 `target_role_arn` 더하기, 세션 태그 끄기(`disable_session_tags`), 세션 정책(`policy`)과 함께 끄기 | 재지 않음 | 모두 실패 |
| 두 비밀에 `kms_key_id`나 자원 정책(`policy`) 더하기, 앱의 비밀에 `replica` 더하기 | 재지 않음 | 모두 실패 |
| `depends_on` 전체 빼기 | 통과 | 실패 |
| `depends_on`에서 정책만, 연결만 빼기 | 재지 않음 | 모두 실패 |
| overlay에 비밀 더하기, 하나로 줄이기, `find`로 바꾸기, Terraform에서 비밀의 이름 바꾸기 | 모두 통과 | 모두 실패 |
| overlay에 `metadataPolicy: Fetch` 더하기 | 통과 | **통과.** `scripts/ci/production-images.test.ts`가 잡는다 |
| 같은 역할에 다른 자원으로 정책을 하나 더 붙이기(인라인, 관리형 연결) | 재지 않음 | **살아남음.** 이유는 아래 한계에 있다 |

- 살아남은 둘은 `terraform fmt`와 TFLint도 통과한다.
- overlay를 바꾸는 넷은 main에서도 `production-images.test.ts`가 막는다. 그 테스트는 정해 둔 이름과 비교하므로 정책과 어긋나는 것은 알지 못한다.
- `depends_on`과 `find`의 변이는 우리 문구가 아니라 `Reference to uninitialized resource`, `Unsupported attribute`로 실패한다. 어느 자원, 어느 자리인지는 그 줄에 나온다.

## 한계

- 좁힌 정책으로 진짜 비밀을 읽어 보지 않았다. AWS가 있어야 한다. 근거는 고정한 버전의 소스와 AWS 문서다. 첫 배포에서 두 ExternalSecret이 Ready인지 본다.
- 이 역할에 다른 자원으로 정책을 하나 더 붙이면 CI가 모른다. `terraform test`는 이름을 적은 자원만 볼 수 있다. CI가 이미 만드는 `terraform-config-inspect`의 출력에는 루트의 모든 자원이 있어, IAM 정책을 붙이는 자원의 목록을 고정하는 검사가 다음 후보다. 공급자에는 역할의 정책을 목록으로 묶는 `aws_iam_role_policies_exclusive`와 `aws_iam_role_policy_attachments_exclusive`가 있다. 이 자원은 더 붙는 것을 막지 않고 apply할 때 목록에 없는 정책을 떼어 낸다. 콘솔에서 붙인 것을 떼는 데 맞고, CI가 놓치는 것은 그대로이고 다른 두 역할에도 같은 문제가 있어 여기서는 넣지 않았다.
- `deploy/k8s/cluster/cluster-secret-store.yaml`을 읽는 CI 검사가 없다. 여기에 `prefix`를 넣으면 읽는 비밀의 이름이, `role`을 넣으면 필요한 권한이 달라지는데 테스트는 overlay의 `key`만 본다.
- 비교하는 overlay는 `external-secret.yaml` 파일 하나다. 다른 파일에 ExternalSecret을 더하면 이 테스트는 모르고, 배포가 웨이브 -1에서 멈춘다.
- 같은 네임스페이스에서 External Secrets의 ServiceAccount로 Pod를 띄울 수 있는 사람은 두 비밀을 읽는다.
- 이미 배포한 환경이 있다면 자원의 주소가 바뀌어 역할과 연결을 새로 만든다. 한 ServiceAccount의 연결은 하나뿐이라 옛것을 지우기 전에 만들면 실패할 수 있고, 그때는 `terraform state mv`로 옮긴다. 배포한 환경이 없어 돌려 보지 않았고 `moved`도 넣지 않았다.

## 완료 기준

- [x] 정책은 문장 하나이고, 동작은 `secretsmanager:GetSecretValue`, 대상은 두 비밀의 ARN뿐이다
- [x] overlay가 읽는 비밀과 정책이 허용하는 비밀이 다르면 `terraform test`가 실패한다
- [x] 역할은 EKS Pod Identity만 맡을 수 있고, 연결은 차트가 만드는 ServiceAccount를 가리킨다
- [x] terraform fmt·validate·test, TFLint, 모듈 검사 셋이 통과한다
- [x] 변이를 실측한다(살아남은 것은 이유를 적는다)
- [x] 임시 커밋 되돌림

## 대화 기록

> **사용자**: 한 회차르루더 해보자

> **사용자**: 주간한도 85프로까지 회차를 계속해라

> **Claude(코디네이터, 설계 전달)**: tooday(github.com/load28/tooday) 88회차 개선의 PR2, T255 "External Secrets의 AWS 권한을 두 비밀 읽기로 좁힌다"의 개발을 맡습니다. PR 하나를 열고 CI가 초록인 것을 확인한 뒤 멈춥니다. 리뷰와 머지는 별도 세션이 합니다. [중략]
>
> - "개발에게 넘길 확인 사항" 전부(신뢰 정책의 Action은 집합으로 비교 등).
> - 시안은 fmt, validate, test까지만 통과했습니다. TFLint와 Terraform 모듈 검사는 여기서 처음 돕니다.
> - main에서 "재지 않음"인 변이 가운데 CI에서 잴 수 있는 것, 그리고 같은 역할에 정책을 하나 더 붙이는 변이를 잡을 길이 있는지.
> - 진짜 AWS에서 확인하지 않았다는 한계를 문서에 적습니다. [중략]

> **Claude(개발)**: 설계에 동의합니다. 역할, 정책, 연결을 루트에 직접 쓰고 정책의 문장 전체를 overlay가 읽는 비밀과 비교하는 구조를 그대로 구현합니다. 테스트는 차트가 받는 값 전체와 `set` 계열까지 보도록 넓힙니다.

> **Claude(코디네이터, 리뷰와 아키텍처 대조 전달)**: #271 리뷰와 아키텍처 대조 결과를 전합니다. [중략]
>
> 필수 R1(리뷰): 역할의 managed_policy_arns나 inline_policy로 넓은 정책을 붙여도 terraform test 22개가 모두 통과합니다. 코멘트의 검사를 더하면 둘 다 실패하고 지금 코드는 통과합니다.
>
> 제안
> - S1(리뷰): 연결의 target_role_arn, 역할의 permissions_boundary, 비밀의 kms_key_id를 더해도 통과합니다. R1과 원인이 같으니(자원의 일부 속성만 봄), 속성을 하나씩 더 적는 대신 권한에 영향을 주는 속성을 자원마다 한 번에 비교하는 구조로 R1과 함께 풀 수 있는지 먼저 봐 주세요. 어렵거나 과하면 R1만 검사로 넣고 나머지는 한계에 적습니다.
> - S2(리뷰): cluster-secret-store.yaml을 읽는 CI 검사가 없다는 것을 deployment.md의 한계에 더하기.
> - 아키텍처 1: 차트 변이 두 개는 main에서도 만들 수 있으니 태스크 문서의 "만들 수 없다"를 "main에서는 재지 않았다"로.
> - 아키텍처 2: deployment.md의 "CI가 보지 못하는 것"을 "지금 CI가 보지 않는 것"으로. [중략]

> **Claude(개발)**: 다섯 모두 동의합니다. R1과 S1은 권한을 정하는 자원마다 값이 있는 속성의 목록 전체를 비교하는 검사 하나로 막습니다.

## 작업 로그

- 2026-12-22: 태스크 문서를 만들고 구현했다. 임시 커밋으로 fmt, TFLint, `terraform test`와 변이를 재고 되돌렸다. validate와 모듈 검사 셋은 PR의 CI에서 확인한다.
- 2026-12-22: 리뷰와 아키텍처 대조를 반영했다. 속성 목록을 비교하는 검사를 더하고 변이 39개를 임시 커밋으로 다시 재고 되돌렸다.
