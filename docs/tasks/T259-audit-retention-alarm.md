# T259 — 감사 기록 정리가 사흘 동안 끝나지 않으면 메일로 알린다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-23
- 완료: 2026-12-23

## 배경

1년이 지난 감사 기록을 지우는 작업([T248](T248-audit-event-retention.md))이 하루에 한 번 돈다. 실패하면 `audit_events_prune_failed`를 남기지만 받는 사람이 없다. 아예 돌지 않으면 줄조차 없고, 지울 것이 없던 날과 구별되지 않는다(`apps/bff/src/platform/db/audit-retention.ts`의 `if (deleted > 0)`). 보존 기간을 넘긴 기록이 몇 달 남아도 알 수 없다.

[Prometheus 문서 "Alerting"의 Batch jobs](https://prometheus.io/docs/practices/alerting/#batch-jobs)는 일괄 작업이 최근에 성공하지 않았으면 알리고, 그 기간은 두 번 돌 시간보다 길게 두라고 한다. 실패를 세지 않고 성공이 없는 것을 본다.

90회차 아키텍처 설계가 정했다. 같은 회차의 T258(소유자 DB 비밀번호), T260·T261(웹)과 동시에 진행한다.

## 작업 내용

목적 하나: 정리가 사흘 동안 한 번도 끝나지 않으면 메일로 알린다.

1. `audit-retention.ts`: 끝나면 지운 것이 0이어도 `audit_events_pruned`를 남긴다. 정한 배치 수를 다 쓰면 `audit_events_prune_unfinished`를 남긴다. 이 줄은 끝난 것으로 세지 않는다.
2. `deploy/terraform/alarms.tf`: 그 줄을 세는 지표 필터, 경보, SNS 토픽과 정책, 메일 구독.
3. `variables.tf`의 `operations_alert_emails`: 기본값이 없고 비우면 plan이 거절한다. `terraform.tfvars.example`에는 빈 목록을 둔다. 예시 주소를 적으면 고치지 않고 apply해도 통과하고 아무도 받지 못한다.
4. 테스트: `tests/alarms.tftest.hcl`, `audit-retention.test.ts`, 그리고 앱이 남긴 줄을 `alarms.tf`가 세는지 보는 `index.test.ts`.
5. `incident-response.md`(이벤트 표, "감사 기록 정리 경보"), `deployment.md`("운영 경보", 첫 배포), `database.md`.

정한 것과 이유:

- **경보는 하나다.** 실패, 돌지 않음, 로그가 모이지 않음을 모두 "끝난 줄이 없다"로 잡는다. 어느 것인지는 런북의 조회 한 번으로 나눈다.
- **UTC 날짜로 센다(`wall_clock_window`).** 아래 "빈 날을 세는 방법"에 이유가 있다. 울리는 시각은 한국 시각 오전 9시 무렵이다.
- **만든 뒤 48시간은 판단하지 않는다.** 48시간은 [CloudWatch가 받는 최대](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/alarm-warm-up.html)다.
- **받는 곳은 토픽에 붙인다.** 경보는 토픽만 안다. Slack 같은 곳을 더할 때 경보를 고치지 않는다.
- **토픽 정책은 이 경보만 보내게 한다.** `aws:SourceArn`에 경보의 ARN을 적는다.

기각한 대안:

- `audit_events_prune_failed`가 나오면 울리기: 돌지 않는 것을 보지 못하고, 다음 날 저절로 되는 실패에도 울린다.
- DB를 보는 점검 Job: 워크로드와 권한이 늘고, 그 Job이 돌지 않는 것을 또 봐야 한다.
- 로그 경보([Log alarms](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/alarm-log.html)): 지표 필터가 필요 없지만 조회를 돌릴 역할이 하나 더 필요하고 조회할 때마다 로그를 읽는다. 이름 하나를 세는 데는 지표 필터로 충분하다.

### 설계와 다른 점

설계의 방향에 동의한다. 경보의 조건 둘은 AWS 문서와 맞지 않아 고쳤다.

1. 기본인 미끄러지는 창 대신 UTC 날짜 창을 쓴다. 설계대로면 로그 수집이 끊겼을 때 사흘이 지나도 울리지 않을 수 있다.
2. 기다리는 48시간을 다 채운다(`only_start_evaluating_after_warm_up_period_ends`). 설계의 기본값이면 문서대로 앱을 먼저 배포해도 헛경보가 날 수 있다.
3. 이름이 앱과 Terraform에 따로 있어 양쪽 테스트가 같은 글자를 고정하는 것까지가 설계였다. `index.test.ts`가 `alarms.tf`를 읽어, 켠 BFF가 찍은 JSON 줄에 그 필드와 값이 있는지 본다. `turbo.json`의 테스트 입력에 `alarms.tf`를 넣어, 이 파일만 바뀌어도 로컬 캐시를 쓰지 않는다.

## 확인한 것

### 빈 날을 세는 방법

[지표 필터 문서](https://docs.aws.amazon.com/AmazonCloudWatch/latest/logs/MonitoringLogData.html): 기본값을 0으로 두면 로그가 들어왔는데 맞는 줄이 없는 동안 0이 나온다. "If no logs are ingested during a one-minute period, then no value is reported." 그래서 로그가 아예 없으면 값이 비고, 비어 있는 날을 무엇으로 볼지는 경보가 정한다.

[빈 값 문서](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/alarms-and-missing-data.html): 미끄러지는 창의 경보는 평가 기간보다 많은 점을 가져온다. 5분 경보의 예에서는 셋을 보려고 다섯을 가져오고, 점이 `0 - - - -`(가장 오래된 하나만 정상)이면 `breaching`이어도 `OK`다. 하루 경보가 몇 점을 가져오는지는 문서에 없다.
달력에 맞춘 창은 "retrieve exactly the data points in the aligned window"라 옛 성공이 섞이지 않는다. AWS는 이 창을 매일 도는 백업의 예로 [설명한다](https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/alarm-evaluation-window.html). 날이 끝나야 그 날을 센다.

| 상황 | 하루의 값 | 결과 |
| --- | --- | --- |
| 정리가 끝났다 | 1 이상 | 정상 |
| 로그는 있는데 끝난 줄이 없다 | 0 | 사흘이면 울림 |
| 로그가 아예 없다 | 없음 → `breaching` | 사흘이면 울림 |

평가 기간의 한도는 하루 단위에서 7일이다([PutMetricAlarm](https://docs.aws.amazon.com/AmazonCloudWatch/latest/APIReference/API_PutMetricAlarm.html): "can't be more than 604,800 seconds"). 사흘은 259,200초다.

### 만든 직후의 헛경보

지표 필터는 만들기 전의 로그를 세지 않는다("Filters do not retroactively filter data"). 앱을 먼저 배포했으면 다음 성공은 최대 하루 뒤다.

기다리는 기간은 기본으로 일찍 끝난다. 문서의 조건은 가장 최근 기간에 점이 있는 것이다. 첫째 날 정오에 만들면 그날의 다른 로그가 0을 만들고, 자정에 창이 (없음, 없음, 0)이 되어 울린다. 48시간을 다 채우면 그 사이에 하루가 통째로 들어가 성공 하나가 잡힌다.

위 두 절은 문서로 따진 것이다. 실제 CloudWatch에서 재지 않았다.

### `wall_clock_window`의 시간대를 적는 이유

시간대의 기본값은 UTC지만 `wall_clock_window {}`처럼 비우면 안 된다. aws 공급자 6.75.0의 `expandEvaluationWindow`(`internal/service/cloudwatch/metric_alarm.go`)는 빈 블록이면 `nil`을 돌려줘 오류 없이 미끄러지는 창이 된다. 소스로 확인했다. 테스트가 이 값을 비교한다.

### 변이

CI 임시 커밋으로 38개를 쟀고 37개를 잡았다(실행 51199894060, 51200579860). 두 실행 모두 바꾸지 않은 상태는 통과했다.

| 바꿈 | 결과 |
| --- | --- |
| 앱: 지운 것이 있을 때만 남기기, 밀려도 끝났다고 남기기, 끝나도 밀렸다고 남기기, 밀리면 아무것도 안 남기기, 실패해도 끝났다고 남기기, 지운 수를 마지막 배치만 세기 | 잡힘 |
| 앱의 이름만, 앱과 단위 테스트의 이름을 함께, 앱과 앱 테스트 전부의 이름을 함께 바꾸기 | 잡힘. 마지막 것은 `alarms.tf`를 읽는 새 테스트만 잡는다 |
| `alarms.tf`와 `alarms.tftest.hcl`을 함께 바꾸기(이름, 필드, 실패 줄을 세기) | 잡힘(같은 새 테스트만) |
| 지표: 실패 줄을 세기, 0을 내지 않기, 1 대신 지운 수를 세기, 다른 로그 그룹 | 잡힘 |
| 경보: 없는 값을 그대로 두거나 괜찮다고 보기, 하루만 보기, 사흘 중 하루만 없어도 울리기, 평균으로 보기, 다른 지표·네임스페이스·차원 | 잡힘 |
| 창: 미끄러지는 창으로, 시간대를 비우기, 서울 시간으로 | 잡힘 |
| 기다리는 기간: 빼기, 하루로, 일찍 끝내기 | 잡힘 |
| 알림: 알리지 않기, 풀렸을 때 알리지 않기, 조치를 끄기, 누구나 보내기, 메일이 아닌 방식, 한 사람에게만 보내기 | 잡힘 |
| 받는 사람이 비었는지 보는 검사 빼기 | 잡힘 |
| `operations_alert_emails`의 기본값을 빈 목록으로 두기 | **살아남음** |

- 살아남은 것은 결과가 같다. 검사는 기본값에도 걸리므로 비우면 plan이 똑같이 거절한다.
- 첫 실행에서 사흘 중 하루만 없어도 울리기, 다른 차원, 한 사람에게만 보내기가 살아남았다. 비교에 조건 둘과 두 번째 주소를 더해 둘째 실행에서 잡았다.

## 한계

- **진짜 AWS에서는 돌리지 않았다.** 지표 필터, 경보의 판단, 메일이 그렇다. 첫 배포에서 `deployment.md`의 "운영 경보"대로 확인한다.
- 울리는 것은 마지막으로 끝난 날에서 사흘이 꽉 찬 뒤다. 하루 가운데 언제 끝났느냐에 따라 사흘에서 나흘이 걸린다. 풀림도 다시 끝난 날이 지나야 온다.
- 첫 배포에서 apply한 다음 날(UTC)까지 앱이 뜨지 않으면 한 번 울린다. 앱을 T259 전으로 되돌려도 울린다.
- 확인 링크를 누르지 않으면 메일이 오지 않는다. apply는 이것을 알리지 않는다.
- 메일 주소는 Terraform 상태와 계획 파일에 남고 plan과 apply의 화면에 나온다. 구독 자원의 값이라 피할 수 없다.
- 메일은 울릴 때 한 통뿐이다. 놓치면 고칠 때까지 다시 오지 않는다. 구독을 확인하기 전에 울린 것도 오지 않는다.
- 토픽은 고객 키로 암호화하지 않는다. AWS가 관리하는 SNS 키로 암호화하면 [CloudWatch가 보내지 못한다](https://repost.aws/knowledge-center/cloudwatch-receive-sns-for-alarm-trigger). 알림에는 경보 이름과 설명, 지표의 값만 있다.
- 배치 수를 다 쓴 날은 남은 행이 0이어도 `audit_events_prune_unfinished`다. 다음 날 끝난다.
- 정리가 끝난 뒤 로그가 모이지 않은 것도 이 경보로 온다. 정리의 문제인지는 런북의 표로 나눈다.
- `operations_alert_emails`의 기본값을 빈 목록으로 두는 변이는 살아남는다. 비우면 거절하는 것은 같다("변이" 절).
- 수집기가 앱의 JSON을 그대로 옮기는 것은 [T239](T239-container-logs-to-cloudwatch.md)가 임시 클러스터에서 쟀다. 새 테스트는 BFF가 찍은 줄까지만 본다.

## 완료 기준

- [x] 지운 것이 0인 날도 끝난 줄이 하나 남고, 배치 수를 다 쓴 날과 실패한 날은 끝난 줄이 없다
- [x] 켠 BFF가 찍은 줄이 `alarms.tf`의 지표 필터와 맞는다. 어느 한쪽의 이름을 바꾸면 실패한다
- [x] 경보의 조건, 알릴 곳, 토픽 정책, 구독 전체가 정한 값과 같고, 메일이 비면 plan이 거절한다
- [x] 변이를 실측하고 임시 커밋을 되돌린다(PR의 CI 결과는 PR에서 확인한다)

## 대화 기록

> **사용자**: 주간한도 90프로까지 진행해보자

> **사용자**: 덧붙임도 개선하자 브랸치 지우는것 빼고

> **Claude(코디네이터, 설계 전달)**: tooday(저장소 load28/tooday) 개선 회차 90의 개발 세션입니다. PR 하나, T259 "감사 기록 정리 경보"를 맡습니다. PR을 열고 멈춥니다. 리뷰와 머지는 별도 세션이 합니다. [중략]
>
> 코디네이터가 정한 것: 경보는 메일로 받습니다. 주소는 변수로 두고 저장소에 값을 적지 않습니다. 실제 주소를 어디에도 적거나 묻지 않습니다. 나중에 Slack 같은 곳을 더할 때 경보 자체를 고치지 않아도 되는 모양인지 봅니다.
>
> 1. 설계를 검토하고, 동의인지 이견인지 정합니다. [중략] 특히 로그가 아예 없는 기간에 지표와 경보가 어떻게 되는지(빈 데이터의 처리, 평가 기간의 한도), 첫 배포 직후의 거짓 경보, 로그 수집이 끊긴 경우를 AWS 공식 문서로 확인합니다.
> 2. 최신 main에서 브랜치를 만들어 구현하고, 테스트와 문서(런북, docs/tasks의 태스크 문서와 index.md 행)를 저장소 규칙대로 씁니다. 앱을 먼저 배포하고 Terraform을 적용하는 순서를 문서에 적습니다.
> 3. 변이를 돌려 테스트가 절반만 고친 코드도 잡는지 봅니다. 앱이 남기는 로그 줄과 Terraform이 찾는 글자가 어긋나면 실패하는지도 봅니다. 살아남은 변이는 이유와 함께 태스크 문서의 한계에 적습니다. [중략]

> **Claude(개발)**: 설계의 방향에 동의합니다. 경보의 조건 둘(날짜를 세는 창, 48시간을 다 기다리기)은 AWS 문서와 맞지 않아 고칩니다.

## 작업 로그

- 2026-12-23: AWS 문서와 aws 공급자 6.75.0의 문서·소스로 설계를 확인하고 구현, 테스트, 문서를 작성했다. 작업 환경에는 Terraform과 `node_modules`가 없어 CI 임시 커밋으로 fmt·validate·`terraform test`, 타입 검사, Biome, 변이를 재고 되돌렸다.
