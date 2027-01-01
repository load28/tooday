# T404 — 밖에서 API 주소를 불러 BFF에 닿지 않으면 메일로 알린다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2027-01-01
- 완료: 2027-01-01

## 배경

켜 둔 경보 둘(`deploy/terraform/alarms.tf`)은 모두 클러스터 안의 로그를 본다. BFF 준비 경보([T397](T397-bff-not-ready-alarm.md))가 세는 `/ready` 요청은 kubelet이 Pod에 직접 보낸다. 그래서 사용자가 지나는 길(DNS → ALB 리스너 443 → Ingress의 호스트 규칙 → BFF 서비스)이 끊겨도 Pod는 준비돼 있고 `/ready`의 200 줄이 계속 나와 어느 경보도 울리지 않는다. DNS 레코드가 바뀌거나 지워짐, Ingress를 고쳐 ALB가 다시 만들어짐, 리스너·보안 그룹이 바뀜, Ingress의 `<API_HOST>` 규칙이 틀림이 그렇다. `docs/operations/deployment.md`의 "경보 권장"이 이것을 다음에 켤 경보로 적어 두었다.

같은 줄은 이 점검이 "ALB·DNS·인증서의 문제를 본다"고 적었지만 Route 53의 HTTPS 점검은 [인증서를 검사하지 않는다](https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/dns-failover-determining-health-of-endpoints.html)("HTTPS health checks don't validate SSL/TLS certificates, so checks don't fail if a certificate is invalid or expired."). 이 문장도 고친다.

## 작업 내용

목적 하나: **Route 53이 밖에서 `https://<api_host>/health`를 불러 BFF가 답하지 않으면 메일로 알린다.**

- `deploy/terraform/variables.tf`: `api_host`. Ingress의 `<API_HOST>`와 같은 값이다. 소문자 호스트 이름만 받는다(`https://`, 경로, 포트, 대문자, 끝의 점, 점이 없는 이름, 하이픈으로 시작하거나 끝나는 라벨, 64자 이상인 라벨, 숫자로 시작하는 마지막 라벨은 plan이 거절한다). `terraform.tfvars.example`에 한 줄.
- `deploy/terraform/api-health-check.tf`:
  - `aws_route53_health_check.api`: `HTTPS_STR_MATCH`, 443, SNI, `/health`, `{"status":"ok"}`, 30초, 실패 3번, 리전 `ap-northeast-1`·`ap-southeast-1`·`us-west-2`.
  - us-east-1의 SNS 토픽 `tooday-<environment>-api-health-alerts`, 토픽 정책(`cloudwatch.amazonaws.com`, `aws:SourceArn`이 이 경보), 메일 주소마다 구독.
  - us-east-1의 경보 `tooday-<environment>-api-unreachable`: `AWS/Route53` `HealthCheckStatus`, 차원 `HealthCheckId`, 1분 `Minimum`이 세 번 잇달아 1보다 작음, 값이 없으면 나쁜 것, 울릴 때와 풀릴 때 모두 새 토픽.
- `tests/api_health_check.tftest.hcl`: 점검의 값, 네 자원의 리전, 경보의 조건, 토픽 정책, 구독, 값이 있는 속성의 목록, `api_host`의 검증을 고정한다. 다른 테스트 파일 여섯은 `api_host`를 받는다.
- `apps/bff/src/app.test.ts`: `api-health-check.tf`의 `resource_path`와 `search_string`을 읽어, BFF가 그 경로에 200으로 답하고 본문 앞 5,120바이트 안에 그 문자열이 있는지 본다. 어느 값을 읽지 못하거나 비어 있으면 실패한다.
- `deployment.md`의 "운영 경보"와 첫 배포, `incident-response.md`의 "API 밖 점검 경보" 절. "경보 권장"에서 이 점검을 지우고, 보지 못하는 인증서 만료와 웹 호스트를 남긴다.

정한 값과 이유:

| 값 | 이유 |
| --- | --- |
| `/health` | DB·Redis를 보지 않는 liveness라(`apps/bff/src/app.ts`) 점검이 잦아도 저장소에 부하가 없다. 준비 상태는 T397이 본다 |
| 문자열 검사 | 호스트 규칙이 틀려 웹이나 ALB 기본 동작이 2xx로 답해도 실패로 본다. 문자열은 [본문 앞 5,120바이트](https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/dns-failover-determining-health-of-endpoints.html) 안에 있어야 한다 |
| 리전 셋 | 가장 적은 수다([Route 53 API의 `Regions`](https://docs.aws.amazon.com/Route53/latest/APIReference/API_HealthCheckConfig.html): "Minimum number of 3 items."). 건강하다는 점검기가 18% 이하일 때만 건강하지 않으므로 한 리전이 흔들려도 울리지 않는다 |
| 경보·토픽·정책·구독은 us-east-1 | Route 53 지표는 [us-east-1에만 있다](https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/monitoring-health-checks.html). 다른 리전의 토픽에 이을 수 있는지는 AWS 문서에서 확인하지 못해 같은 리전에 둔다 |
| 자원마다 `region` 인수 | AWS provider 6.0부터 [대부분의 자원이 `region`을 받아](https://github.com/hashicorp/terraform-provider-aws/blob/main/website/docs/guides/enhanced-region-support.html.markdown) provider 블록을 더 두지 않아도 된다. 테스트가 네 자원의 리전을 설정값 그대로 고정하고, `default_tags`를 두 번 적지 않는다. Route 53과 IAM은 전역이라 인수가 없다 |
| 1분 `Minimum`을 세 번, 값이 없으면 나쁜 것 | 지표는 [1분마다 오고 1이 건강, 0이 건강하지 않음](https://docs.aws.amazon.com/Route53/latest/DeveloperGuide/monitoring-cloudwatch.html)이다. 지표가 사라져도 알린다 |

### 기각한 대안

| 방법 | 까닭 |
| --- | --- |
| 운영 리전의 기존 토픽에 잇기 | 경보가 us-east-1에 있어야 하고, 다른 리전의 토픽에 이을 수 있는지 확인하지 못했다 |
| 별칭 provider(`aws.us_east_1`) | 설계의 안이었다. 자원별 `region`이 같은 일을 하고 provider 블록과 테스트 파일의 provider를 늘리지 않는다. 아키텍처가 동의했다 |
| 밖에서 `/ready`를 부르기 | 점검기의 잦은 요청마다 DB·Redis를 묻고 T397과 겹친다 |
| 같은 점검으로 인증서 만료를 보기 | 점검이 인증서를 검사하지 않는다. ACM의 `DaysToExpiry`는 다음 후보다 |
| 웹 호스트도 함께 | 목적이 둘이 된다. 같은 꼴로 다음 후보다 |

## 확인한 것

작업 환경에 Terraform과 의존성이 없어 CI의 임시 커밋으로 재고 되돌렸다.

바꾸지 않은 상태에서 `terraform fmt -check`, `tflint`, `terraform validate`, `terraform test`(32개), 가짜 AWS의 `terraform-app-secrets.test.ts`, BFF의 `app.test.ts`(health)가 통과했다.

**변이.** 틀리게 고친 마흔셋을 테스트가 모두 잡는다([실행](https://github.com/load28/tooday/actions/runs/53075491335)). 리뷰가 찾은 놓친 변이 다섯을 고친 뒤, 그것을 포함한 terraform 변이 마흔하나를 다시 재어 모두 잡았다(아래 표의 마지막 줄).

| 바꿈 | 잡는 것 |
| --- | --- |
| 경보, 토픽, 토픽 정책, 구독 가운데 하나에서만 `region`을 뺌, 리전을 `us-west-2`로 | `api_health_check.tftest.hcl` |
| 점검: 문자열 검사 없는 `HTTPS`, 경로 `/ready`, 문자열에 공백, 실패 1번, 리전 둘, 10초, 포트 80, 고정한 주소, `invert_healthcheck`·`disabled`·`measure_latency`를 켬 | `api_health_check.tftest.hcl` |
| 경보: 값이 없으면 괜찮다고 봄, 차원을 빼거나 다른 id, 풀림을 안 알림, `Average`, 한 번만 봄, 기준 0, 다른 지표, 운영 리전의 토픽으로 보냄, 조치를 끔 | `api_health_check.tftest.hcl` |
| 토픽 정책에서 `aws:SourceArn` 조건을 뺌 | `api_health_check.tftest.hcl` |
| `api_host` 검증: `https://`·포트·끝의 점·점 없는 이름을 받음, 끝 고정을 뺌, 소문자로 바꿔 비교, 하이픈을 거절 | `api_health_check.tftest.hcl` |
| 리뷰 뒤([실행](https://github.com/load28/tooday/actions/runs/53078877795)): 라벨 규칙을 줄인 정규식, 라벨 길이 제한 없음, 라벨 앞이나 뒤의 하이픈을 받음, 숫자로 시작하는 마지막 라벨을 받음, `enable_sni`를 끄거나 뺌 | `api_health_check.tftest.hcl` |
| tf의 경로를 `/ready`로, 문자열에 공백, 경로 줄이 없음, 문자열 이름을 바꿈, 문자열을 비움 | `app.test.ts` |
| BFF `/health`: 필드를 더함, 공백을 넣은 본문, 204, 문자열을 5,120바이트 뒤에 둠 | `app.test.ts` |

앞선 실행에서 태그와 차원을 객체로 적어 맵과 비교가 맞지 않았고, `tomap`으로 고쳤다. 변이에 쓴 스크립트는 프로젝트 노트에 두고 저장소에는 남기지 않았다.

## 대가와 한계

- **실제 AWS에서는 만들지 않았다.** 테스트는 가짜 키의 provider와 override로 AWS를 부르지 않는다. 점검, 지표, 경보, 메일은 첫 배포에서 점검이 건강해져 경보가 풀렸다는 메일로 확인한다. 그 전에는 `ALARM`이다.
- 확인 메일이 주소마다 한 통 더 온다(us-east-1의 토픽).
- 보지 못하는 것: 인증서 만료, 준비된 Pod가 하나도 없지만 `/health`는 답하는 장애(T397이 본다), 준비된 뒤 죽기를 되풀이하는 장애, 웹 호스트.
- 점검 요청마다 BFF가 요청 로그를 한 줄 남긴다. 줄 수는 재지 않았다.
- 점검 하나(HTTPS와 문자열 검사는 추가 요금)와 경보 하나의 요금이 더 든다. 금액은 [요금 문서](https://aws.amazon.com/route53/pricing/)에 따르며 계산하지 않았다.
- `api_host`는 필수다. 이미 배포한 환경은 `terraform.tfvars`에 더해야 plan이 돈다.

## 완료 기준

- [x] 점검·토픽·정책·구독·경보가 위 값으로 있고 `api_health_check.tftest.hcl`이 그 값과 리전을 고정한다
- [x] `api_host`가 호스트 이름만 받는다
- [x] BFF가 점검이 부르는 경로와 찾는 문자열에 맞게 답하는지 `app.test.ts`가 본다
- [x] 변이를 실측하고 임시 커밋을 되돌린다
- [x] 문서가 인증서를 보지 못한다고 적는다

## 대화 기록

> **사용자**(2027-01-01): 한회차 더해봐

> **Claude(코디네이터, 설계 전달)**: 너는 tooday(load28/tooday) 124회차 T404의 개발 세션이다. [중략] 요지: API 호스트의 /health를 Route 53이 세 리전에서 HTTPS와 문자열({"status":"ok"})로 점검하고, us-east-1에 경보와 SNS 토픽을 둔다(Route 53 지표는 us-east-1에만 있음). 새 변수 api_host는 호스트 이름만 받게 검증한다. Route 53 HTTPS 점검은 인증서를 검사하지 않으므로 deployment.md의 "인증서 문제를 본다"는 문장을 고친다. 실제 AWS에서는 만들지 않으며 첫 배포 메일로 확인한다고 문서에 적는다. [중략]

> **Claude(개발)**: 설계에 동의하고, 한 곳만 바꿔 진행합니다.
>
> - **us-east-1 자원을 만드는 방법:** 별칭 provider 대신 AWS provider 6의 자원별 `region` 인수(`region = "us-east-1"`)를 씁니다. [중략]

> **Claude(코디네이터, 아키텍처 의견 전달)**: 아키텍처가 자원별 region 방식에 동의했습니다(레포 ~> 6.0, lock 6.75.0). 대조 때 경보·토픽·구독·토픽 정책 네 자원 모두에 region이 있는지 봅니다. 정책만 빠지면 다른 리전의 토픽에 정책을 걸려 하게 되니, 네 자원 모두 region을 고정하는 테스트와 "정책에서만 region을 뺀" 변이도 넣어 주세요.

> **Claude(코디네이터, 아키텍처 의견 전달)**: 아키텍처가 app.test.ts 테스트 방향에 동의했습니다(T405·T406과 겹치지 않음). 대조 때 볼 것이니 미리 넣어 주세요: tf에서 경로나 문자열을 찾지 못하면 테스트가 실패하는지(빈 값으로 통과하지 않는지), tf의 search_string이나 BFF /health 본문을 바꾼 변이를 잡는지.

> **Claude(코디네이터, 리뷰 전달)**: #426 리뷰 결과(기준 f65c643): 필수 2, 제안 2. 아키텍처 대조는 R·S 없었습니다.
> - R1: api_host 정규식의 라벨 규칙(앞뒤 하이픈, 63자, 마지막 라벨이 영문으로 시작)을 테스트가 고정하지 않아 변이 4개가 통과(리뷰 실행 53077970006). 거절 사례를 더하거나, 정규식을 테스트가 고정하는 만큼으로 줄이기.
> - R2: 태스크 문서의 "리전 셋이 가장 적은 수" 인용처가 틀림. 공급자 문서에는 최소 개수가 없고 최소 3은 Route 53 API 문서(HealthCheckConfig)에 있음.
> - S1: enable_sni = false 변이가 통과. S2: deployment.md에도 api_host가 필수라는 한 줄.
>
> [중략]

> **Claude(개발)**: 리뷰 넷 모두 동의하고 고칩니다. [중략] 정규식을 줄이지 않고 테스트가 규칙을 고정하게 합니다. [중략] override 아래에서는 공급자의 기본값이 채워지지 않아 단언만 더하면 값이 비므로, 설정에 `enable_sni = true`를 적고 점검 값 단언에 넣습니다.

## 작업 로그

- 2027-01-01: 점검·토픽·경보와 테스트, 문서를 넣었다. fmt·tflint·validate·terraform test(두 묶음)·BFF 테스트를 CI의 임시 커밋에서 돌리고 변이를 쟀다.
- 2027-01-01: 리뷰(필수 2, 제안 2)를 반영했다. 라벨 규칙의 사례와 SNI를 테스트로 고정하고, 리전 최소 수의 인용처와 배포 문서를 고쳤다. terraform test 37개가 통과하고 변이 41개를 잡았다.
