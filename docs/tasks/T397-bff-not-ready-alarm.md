# T397 — 준비된 BFF가 하나도 없으면 메일로 알린다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-31
- 완료: 2026-12-31

## 배경

운영에서 BFF가 모두 멈춰도 알려 주는 것이 없다. [T394](T394-ask-user-only-when-cookies-arrive.md)부터 웹은 문서를 그릴 때 BFF를 부르지 않아 웹의 로그에도 나타나지 않고, 런북은 "이 줄로 알 수 없다"고 적어 두었다. 켜 둔 경보는 감사 기록 정리([T259](T259-audit-retention-alarm.md)) 하나다.

## 작업 내용

목적 하나: **BFF의 어느 Pod도 5분 동안 준비 점검에 200으로 답하지 않으면 메일로 알린다.**

BFF는 요청마다 `request` 한 줄을 남기고 준비 점검(`/ready`)도 여기에 든다(`apps/bff/src/platform/logging.ts`의 `createRequestLogger`). kubelet이 5초마다 부르므로(`deploy/k8s/base/bff.yaml`) 쓰는 사람이 없어도 줄이 나온다. T259의 길을 그대로 쓴다.

- `deploy/terraform/alarms.tf`: 그 줄 가운데 200인 것을 세는 지표 필터와 경보. 토픽 정책의 `aws:SourceArn`에 새 경보를 더한다.
- `tests/alarms.tftest.hcl`: 필터, 경보의 조건, 정책, 값이 있는 속성의 목록을 고정한다.
- `apps/bff/src/index.test.ts`: 켠 BFF가 찍은 줄을 `alarms.tf`의 조건으로 센다. 200인 준비 점검은 세고, 503인 준비 점검과 200인 `/health`는 세지 않는다.
- `incident-response.md`에 "BFF 준비 경보" 절을 더하고, `deployment.md`의 "운영 경보"를 경보 둘에 맞춘다. "경보 권장"의 `IncomingLogEvents`는 이 경보가 대신하므로 지운다.

정한 값과 이유:

| 값 | 이유 |
| --- | --- |
| 1분씩 다섯 번 모두 | RDS의 주 서버 교체는 [보통 60~120초](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/Concepts.MultiAZ.Failover.html)이고 그동안 `/ready`는 503이다. 스스로 끝나는 교체에는 울리지 않게 한다 |
| 값이 없으면 나쁜 것(`breaching`) | 로그가 아예 없는 1분에는 기본값 0도 [나오지 않는다](https://docs.aws.amazon.com/AmazonCloudWatch/latest/logs/MonitoringLogData.html). Pod나 클러스터가 통째로 없어진 때가 그렇다 |
| 벽시계 창(UTC) | 미끄러지는 창은 값이 빠지면 더 앞의 값까지 [끌어와](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/alarms-and-missing-data.html) 옛 200 때문에 늦게 울릴 수 있다. 벽시계 창은 정한 다섯 구간만 보고, 1분 주기를 [받는다](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/alarm-evaluation-window.html) |
| 풀릴 때도 메일 | 사용자가 다시 쓸 수 있게 된 때를 안다 |

### 기각한 대안

| 방법 | 까닭 |
| --- | --- |
| ALB의 `UnHealthyHostCount` | 준비되지 않은 Pod는 [EndpointSlice에서 빠지고, 컨트롤러가 그 변경을 받아 대상에서 뺀다](https://docs.aws.amazon.com/eks/latest/best-practices/load-balancing.html). 뒤의 설명은 Pod가 끝나는 때의 것이다. 설계는 컨트롤러 v3.8.0의 소스([고르는 곳](https://github.com/kubernetes-sigs/aws-load-balancer-controller/blob/v3.8.0/pkg/backend/endpoint_resolver.go), [빼는 곳](https://github.com/kubernetes-sigs/aws-load-balancer-controller/blob/v3.8.0/pkg/targetgroupbinding/resource_manager.go))에서 봤고, 개발과 리뷰는 이 소스를 열지 못했다. 빠진 대상은 이 수에 [더해지지 않고, 등록된 대상이 없으면 값이 나오지 않는다](https://docs.aws.amazon.com/elasticloadbalancing/latest/application/load-balancer-cloudwatch-metrics.html) |
| ALB의 `HTTPCode_ELB_5XX_Count` | 0이 아닐 때만 나온다. 아무도 쓰지 않는 시간의 장애가 보이지 않는다 |
| Route 53 상태 확인 | ALB·DNS·인증서까지 보지만 지표가 us-east-1에 생겨 토픽이 하나 더 필요하다. 보는 것이 달라 "경보 권장"에 둔다 |

## 확인한 것

작업 환경에 의존성과 Terraform이 없어 CI의 임시 커밋으로 재고 되돌렸다.

**세는 줄이 안 남는 경우.** 코드와 설정을 읽어서 봤다.

- BFF의 로거에는 레벨 설정도 표본 추출도 없다. 요청 로그는 `NODE_ENV=test`에서만 꺼진다. production overlay는 `NODE_ENV=production`, `BFF_LOG_FORMAT=json`이다. 형식을 `pretty`로 바꾸면 줄을 세지 못해 경보가 울린다.
- 수집기는 앱의 JSON을 그 객체 그대로 옮긴다. `reserve_data`를 켜지 않아 [파싱한 필드만 남는다](https://docs.fluentbit.io/manual/data-pipeline/filters/parser). [T239](T239-container-logs-to-cloudwatch.md)가 임시 클러스터에서 앱이 찍은 것과 같은 객체로 오는 것을 쟀다. 그래서 필터의 `$.message`, `$.path`, `$.status`는 앱의 필드 이름이다.
- 같은 로그 그룹에 웹의 로그도 모이지만 웹은 요청 로그를 남기지 않고, 웹의 준비 점검은 `/robots.txt`다.

**변이.** 틀리게 고친 서른다섯을 테스트가 모두 잡는다([실행](https://github.com/load28/tooday/actions/runs/52966640352)). 바꾸지 않은 상태는 통과한다.

| 바꿈 | 잡는 것 |
| --- | --- |
| 필터에서 상태나 경로의 조건을 뺌, 503이나 `/health`를 셈, `&&`를 `\|\|`로, 200을 글자로 | `alarms.tftest.hcl`, `index.test.ts` |
| `alarms.tf`와 `alarms.tftest.hcl`을 함께: 상태 조건을 뺌, 경로 조건을 뺌, `status`·`path`·줄 이름을 다른 것으로, 200을 글자로 | `index.test.ts` |
| 기본값 0을 뺌, 다른 로그 그룹 | `alarms.tftest.hcl` |
| 경보: 값이 없으면 괜찮다고 보거나 그대로 둠, 1분만 봄, 한 주기를 5분으로, 다섯 중 하나만 나빠도 울림, 미끄러지는 창, 다른 지표, 울림이나 풀림을 안 알림, 조치를 끔, 48시간 기다림을 더함 | `alarms.tftest.hcl` |
| 토픽 정책에서 새 경보나 옛 경보를 뺌 | `alarms.tftest.hcl` |
| BFF: 로그의 줄 이름·`path`·`status`의 이름을 바꿈, `status`를 글자로, 준비 점검을 로그에서 뺌, 실패한 점검만 남김, 준비 안 됨에도 200으로 답함 | `index.test.ts` |
| BFF: production에서 요청 로그를 끔 | `config.test.ts` |

[첫 실행](https://github.com/load28/tooday/actions/runs/52965553023)에서 필터의 경로 조건을 빼는 것을 `index.test.ts`가 잡지 못했다. 그러면 준비 점검이 실패하는 동안에도 200인 `/health`를 세어 경보가 울리지 않는다. 테스트가 `/health`도 부르게 고치고 다시 쟀다.

## 대가와 한계

- **실제 AWS에서는 돌리지 않았다.** 지표 필터, 경보의 판단, 메일이 그렇다. 첫 배포에서 풀렸다는 메일로 확인한다.
- 새 테스트는 BFF가 찍은 줄까지만 본다. 수집기를 지난 모양은 T239의 측정과 설정에 기댄다. 테스트가 `alarms.tf`의 조건을 스스로 읽어 비교하는 것이고, CloudWatch의 필터 문법을 돌리는 것은 아니다.
- 준비된 Pod가 하나라도 있으면 울리지 않는다. `/ready`는 200인데 요청이 실패하는 장애, ALB·DNS·인증서의 문제도 못 본다.
- **Pod들이 준비된 뒤 죽기를 되풀이하면 울리지 않는다.** 다시 뜰 때마다 200을 남겨 5분 안에 하나는 들어간다. 이것을 보는 경보는 목적이 달라 "경보 권장"에 둔다. 리뷰가 찾았고 개발이 따로 계산해 같은 값을 얻었다. 실제 클러스터에서 재지 않았다.

  | 준비된 뒤 죽기까지 | 준비된 Pod가 하나라도 있던 시간 | 6시간 동안 울린 때 |
  | --- | --- | --- |
  | 5초 | 3.4% | 없음 |
  | 30초 | 19.0% | 없음 |
  | 120초 | 39.1% | 없음 |

  조건: Pod 둘이 37초 어긋나 뜨고, 켜져서 준비되기까지 4초, 준비 점검은 5초마다, 다시 띄우는 간격은 10초부터 두 배씩 [5분까지](https://docs.cloud.google.com/kubernetes-engine/docs/troubleshooting/crashloopbackoff-events)다. 150초 어긋나도 울리지 않았다.
- BFF가 kubelet의 제한 시간(3초)보다 늦게 200으로 답하면 준비되지 않은 Pod인데도 줄은 200으로 남는다. DB 점검은 2초에 끊으므로, 프로세스 자체가 느려진 때의 일이다.
- 첫 배포에서는 앱이 뜰 때까지 `ALARM`이다. 일부러 앱을 내려도 울린다.
- 메일은 울릴 때와 풀릴 때 한 통씩이다. 구독을 확인하기 전에 울린 것은 오지 않는다.
- 사용자 지정 지표 하나와 경보 하나의 요금이 더 든다. 금액은 확인하지 않았다.

## 완료 기준

- [x] 필터, 경보의 조건, 토픽 정책이 `alarms.tftest.hcl`에 고정된다
- [x] 켠 BFF의 로그에서 `alarms.tf`의 조건이 200인 준비 점검만 세고 503인 것과 `/health`는 세지 않는다. 로그의 줄 이름이나 필드 이름을 바꾸면 실패한다
- [x] 메일을 받은 사람이 따를 런북 절이 있고, 런북의 "알 수 없다" 문단이 이 경보를 가리킨다
- [x] 변이를 실측하고 임시 커밋을 되돌린다

## 대화 기록

> **사용자**(2026-12-31): 회차 하나 더하자

> **Claude(코디네이터, 설계 전달)**: load28/tooday 123회차 T397의 개발 세션입니다. 목적은 하나입니다: 운영에서 준비된 BFF가 하나도 없으면 메일로 알리는 경보를 둡니다.
>
> [중략]
>
> 특히 볼 것
> - 로그 필터의 모양이 BFF가 실제로 남기는 /ready 로그 줄(그리고 수집기가 감싼 뒤의 모양)과 맞는지. 로그 필드 이름을 바꾸면 테스트가 실패하는지
> - 로그 레벨 설정이나 표본 추출로 그 줄이 안 남는 경우가 있는지
> - 값이 없을 때의 처리(treat_missing_data)와 평가 기간이 뜻대로인지 CloudWatch 공식 문서로 확인
> - 메일을 받은 사람이 무엇을 볼지 런북에 있는지
>
> AWS에 실제로 적용하는 일(terraform apply 등)은 하지 않습니다. [중략]

> **Claude(개발)**: T397 설계에 동의합니다. 지금 main(24e4812)의 코드와 공식 문서로 맞춰 봤고, 바로 구현합니다.
>
> [중략]
>
> 시안에서는 런북을 조금 고칩니다. `readiness_check_failed`는 되풀이되지 않는 줄이라 장애가 시작된 때로 거슬러 찾아야 하는데, 시안에는 그 말이 없습니다.

> **Claude(코디네이터, 리뷰 전달)**: #420 리뷰 결과를 전합니다. 필수 2, 제안 3이고 모두 문서입니다. 경보, 필터, 테스트에는 지적이 없습니다. [중략]
> - R1: Pod 둘이 준비된 뒤 죽기를 되풀이하면, 계산으로는 6시간 중 준비된 Pod가 있던 시간이 3.4%여도 울리지 않습니다. "못 보는 것"에 이 장애를 더합니다.
> - R2: 런북이 로그 줄만 보라고 해서 강제 종료되거나 응답이 없는 Pod는 원인을 못 찾습니다. kubectl describe pod 안내를 더합니다.
>
> [중략]
>
> 코디네이터 의견: 되풀이해 죽는 장애를 잡는 것은 다른 경보이고 이 PR의 목적(준비된 BFF가 하나도 없음)과 달라, 이번에는 한계로 적고 다음 후보로 넘깁니다. [중략]

## 작업 로그

- 2026-12-31: 설계의 시안을 받아 구현하고, 런북의 표와 테스트의 조건 읽기를 다듬었다. 변이를 CI의 임시 커밋으로 돌린 뒤 되돌렸다.
- 2026-12-31: 리뷰의 필수 둘과 제안 셋을 반영했다. 모두 문서다.
