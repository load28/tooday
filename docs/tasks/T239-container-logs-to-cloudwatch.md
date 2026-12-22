# T239 — 앱 컨테이너 로그를 CloudWatch Logs에 모은다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-22
- 완료: 2026-12-22

## 배경

BFF·웹·마이그레이션 컨테이너의 로그는 노드의 파일(`/var/log/pods`)에만 있다. Pod가 지워지거나 노드가 사라지면 로그도 함께 없어진다.
침해 대응 런북 4절은 `bff.log`를 조회하라고 적지만 그 파일을 어디에서 얻는지, 지난 로그가 남아 있는지는 정해져 있지 않다.
81회차 아키텍처 설계가 이 태스크를 정했다(아키텍처 노트 `.task-notes/cmsg_01XfLSSnCN2beYXJeMJZBGRERRnQshcdF7a6SV9oVHLKjC/working-notes.md`).
80회차에는 웹 로그에 BFF 응답이 남아 멈췄고, T240이 그 원인을 고쳤다. 같은 회차의 T241(BFF 인증)이 먼저 머지된다.

근거 원문(2026-12-22에 확인):

| 대상 | 원문 | 내용 |
| --- | --- | --- |
| 차트 | fluent/helm-charts `fluent-bit-collector` 1.2.1 묶음(sha256 `014318d3…a5d3da2`) | appVersion 5.2.2, `kubeVersion`과 호환표 없음. `hostVolumes`는 언제나 읽기 전용으로 붙인다 |
| 재시도 | fluent-bit-docs `administration/scheduling-and-retries.md`, `pipeline/outputs/cloudwatch.md` | `retry_limit` 기본값 1, `no_limits`는 포기하지 않는다. `scheduler.cap` 기본값 2000초 |
| 버퍼 | fluent-bit-docs `pipeline/buffering.md` | `storage.total_limit_size`를 넘으면 가장 오래된 묶음을 버린다 |
| 상태 검사 | fluent-bit v5.2.2 `src/http_server/api/v1/health.c`, `src/flb_engine.c` 762~950행, `src/flb_task.c` 343행 | `errors`와 `retries_failed`만 본다. `no_limits`의 재시도는 어느 쪽에도 들어가지 않는다 |
| 지워진 스트림 | fluent-bit v5.2.2 `plugins/out_cloudwatch_logs/cloudwatch_api.c` 2230~2243행 | `ResourceNotFoundException`이면 그 묶음을 재시도 없이 버린다 |
| 로그 그룹 | terraform-provider-aws v6.75.0 `website/docs/r/cloudwatch_log_group.html.markdown` | 받는 보관 일수, `deletion_protection_enabled` |
| 경보 지표 | CloudWatch Logs 사용자 가이드 "Monitoring with CloudWatch metrics" | `IncomingLogEvents`, 차원 `LogGroupName`, 통계 Sum |
| 새 파일 찾기 | fluent-bit-docs `pipeline/inputs/tail.md`, aws-samples/amazon-cloudwatch-container-insights `fluent-bit.yaml` | `refresh_interval` 기본값 60초, AWS 예시는 10초 |
| 로그에서 뺄 것 | OWASP Logging Cheat Sheet "Data to exclude" | 세션 식별 값, 토큰, 비밀번호, DB 접속 문자열, 암호화 키, 민감한 개인정보 |

## 구현 전 확인: 로그에 비밀값이 남는가

모으기 전에 main(6dba3e2)의 운영 이미지를 CI에서 돌려 로그를 다시 쟀다(임시 커밋, Actions run 50982416456). 가짜 비밀번호·토큰·쿠키·이메일·태스크 제목·접속 문자열을 넣고, 로그에 그 글자가 남는지 찾았다.

| 부분 | 상황 | 비밀값·개인정보·태스크 내용 |
| --- | --- | --- |
| 웹 + 응답을 바꿔 가며 주는 가짜 BFF | 56 | 0 |
| BFF + 실제 PostgreSQL·Redis(깨진 입력, 깨진 스키마, 장애, 잘못된 설정) | 47 | 0 |
| 임시 화면이 없는 운영 빌드 + 실제 BFF | 8 | 0 |

- 오류 문구가 값을 잘라 싣는 경우를 놓치지 않게, 표식의 앞부분만 남아도 찾도록 80회차 스크립트를 고쳤다. JWT 모양의 글자도 찾았다.
- 있어야 하는 표식은 모두 있었다(웹의 렌더 오류 문구, BFF의 id 자리 글자, 없는 CA 파일의 경로). 그래서 측정이 로그를 읽지 못한 것이 아니다.
- 남는 것: 보안 이벤트의 IP·`userId`·`emailHash`, 요청한 사람이 id·경로 자리에 넣은 글자(예: `invalid input syntax for type uuid: "…"`), 설정 파일의 경로.
- 증명하지 못한 것: 실제 BFF와 붙은 웹은 DB나 BFF가 꺼져도 아무것도 찍지 않아, 이 상황의 0건은 안전하다는 근거가 아니다. 정해 둔 상황만 쟀다.

## 작업 내용

목적 하나: `tooday` 네임스페이스 컨테이너의 로그를 Pod·노드와 따로 보관하고, 런북이 그 로그를 조회하게 한다.

1. `deploy/terraform/container-logs.tf`(새): 로그 그룹(120일, 삭제 보호)과 쓰기 정책, 수집기의 네임스페이스·ServiceAccount 이름.
2. `main.tf`: 수집기의 Pod Identity 역할. `addons.tf`: 수집기 릴리스. 둘 다 이름을 1의 local에서 읽어 어긋나지 않는다.
3. `fluent-bit-collector-values.yaml`(새): 수집기 설정. 리전·그룹 이름·ServiceAccount 이름만 Terraform이 둘째 values로 준다.
4. `variables.tf`의 `container_log_retention_days`, `outputs.tf`의 `container_log_group`.
5. `tests/container_logs.tftest.hcl`(새), `tests/chart_versions.tftest.hcl`(새 모듈의 대역).
6. `docs/operations/deployment.md`: 새 절 "컨테이너 로그", 비용, 차트·쿠버네티스 버전 규칙, 경보 권장. `docs/security/incident-response.md` 4절: 로그의 위치와 Logs Insights 조회 예.

앱 코드와 로그 형식, `deploy/k8s`, 로컬 kind, CI 단계는 바꾸지 않았다. **이 PR은 설정만 만들고 어디에도 적용하지 않는다.** 적용하면 CloudWatch Logs와 NAT 게이트웨이 비용이 생긴다.

아키텍처 시안에서 고친 것:

- **전송이 막히면 수집기가 NotReady가 된다**는 설명을 뺐다. 상태 검사는 포기한 재시도만 세는데 `no_limits`는 포기하지 않는다. 전체가 멈춘 신호는 지표 `IncomingLogEvents`가 끊기는 것으로 바꾸고, 노드 하나만 막힌 경우를 확인하는 순서를 문서에 적었다.
- `scheduler.cap: 60`: 기본값이면 긴 장애가 끝난 뒤에도 최대 약 33분 늦게 다시 보낸다.
- `refresh_interval: 10`: 기본값이면 60초 안에 생겼다 지워진 Pod의 로그를 놓친다.

고르지 않은 대안: 재시도 횟수를 정해 NotReady를 살리기(횟수를 넘긴 로그를 버린다), 수집기에서 비밀값 거르기(노드 파일과 `kubectl logs`에는 그대로 남는다), Kubernetes 필터로 Pod 정보 붙이기(클러스터 전체 Pod를 읽는 권한이 필요하다),
다른 네임스페이스까지 모으기(무엇을 남기는지 확인하지 않았다), 수집기 자신의 로그 모으기(막힌 길로는 나가지 못한다).

## 실측: 쿠버네티스 1.37 임시 클러스터 (CI 러너의 kind)

저장소의 `fluent-bit-collector-values.yaml`을 그대로 쓰고, 보내는 곳(가짜 CloudWatch Logs 서버의 주소·포트, 인증서 확인 끄기)과 가짜 AWS 키만 덧붙였다. 노드 이미지는 `kindest/node:v1.37.0@sha256:a1ed56cf…80ae5`(노드 1개)이다.
lock의 helm 공급자 3.3.0으로도 `addons.tf`의 릴리스를 설치했고(로그 그룹 이름만 문자열로 바꿈) 다시 plan하면 변경이 없었다. Actions run은 50983781995(공급자 설치), 50985825456(아래 표), 50986971054(버퍼가 다 찰 때)다.

| 상황 | 결과 |
| --- | --- |
| JSON 줄 | 앱이 찍은 것과 같은 객체로 온다. 이벤트 시각이 containerd가 줄을 적은 시각과 밀리초까지 같다 |
| JSON이 아닌 줄, 표준 오류, 40KB JSON 한 줄 | 원문이 `log`에, 구분이 `stream`에 있다. 40KB 줄은 하나로 합쳐져 온다 |
| `tooday-x` 같은 다른 네임스페이스, `kubectl exec`의 출력 | 오지 않는다 |
| 수집기보다 먼저 뜬 Pod, 20초 살다 지워진 Pod 5개 | 첫 줄이 모두 온다 |
| 줄을 찍는 중에 수집기 Pod를 지움 | 번호를 붙인 5,000줄이 모두 온다 |
| 서버를 1분 끄고 그 사이 수집기 Pod도 지움 | 9,000줄이 모두 온다 |
| 서버를 3분 끄고 Pod 10개가 약 240MB를 찍음 | 24만 줄이 모두 온다. 수집기는 내내 Ready이고 상태 검사는 200, 재시도는 5,468번이었다. 앱 Pod는 재시작하지 않았다 |
| 서버를 켠 뒤 모두 도착할 때까지 | `scheduler.cap: 60`은 80초, 기본값은 420초가 지나도 300줄이 오지 않았다 |
| 버퍼 500M이 다 참(Pod 20개가 약 680MB) | 오래된 줄부터 버리고 가장 새 줄은 온다. 디스크 버퍼는 485MiB에서 멈췄다. 재시작과 OOM은 없고 상태 검사는 200이었다 |
| 스트림이 없다고 한 번 답함 | 그 묶음 하나만 버리고 다음 묶음부터 온다 |
| 수집기 Pod의 권한 | 쿠버네티스 API 토큰이 없고, 노드에서 쓰는 곳은 버퍼 폴더뿐이다. 차트가 만든 객체는 DaemonSet·ConfigMap·ServiceAccount뿐이다 |

- 메모리 한도 256Mi는 그대로 둔다. 장애 동안 Pod의 메모리 사용량은 한도 가까이 보이지만(최대 251MiB) 거의 모두 버퍼 파일의 페이지 캐시라 커널이 회수한다. 버퍼가 다 찼을 때 프로세스가 쓴 메모리는 약 12MiB였다.
- 런북의 조회 예가 쓰는 필드(`message`, `category`, `userId`, `ip`, `requestId`)가 받은 레코드에 모두 있었다. 조회 문장 자체는 실제 Logs Insights에서 돌려 보지 못했다.
- 줄이 JSON 객체 뒤에 다른 글자를 붙인 꼴(`{"a":1} trailing`)이면 뒤 글자가 버려진다. 앞의 111개 상황에서 `{`로 시작한 줄(600자 미만 316줄)은 모두 온전한 JSON이었다.

### 변이

| 대상 | 결과 |
| --- | --- |
| `terraform test`·TFLint 41개(보관, 삭제 보호, 권한, 연결, 릴리스, 수집기 설정) | 40개가 실패로 잡힌다. 바꾸지 않은 상태는 통과한다 |
| 수집기 설정 7개를 실제 클러스터에서 | `read_from_head` 끔, `reserve_data` 켬, `refresh_interval` 뺌, `retry_limit` 뺌, 입력 버퍼를 메모리로, 디스크 버퍼 끔은 해당 항목이 깨진다. 내장 `json` 파서로 바꾼 것은 결과가 같았다 |

- 놓치는 하나: `main.tf`가 역할 모듈에 이 정책 문서 대신 빈 목록을 넘기는 경우. 모듈이 정책 내용을 출력하지 않아 테스트가 읽을 수 없다. 정책 문서의 내용과, 역할에 정책이 붙는다는 것까지만 본다.
- 내장 `json` 파서는 `time`을 다른 시각 꼴로 읽으려다 실패해서 결과가 같다. 그 실패에 기대지 않으려고 시각을 읽지 않는 파서를 따로 두고, `terraform test`가 그 설정을 고정한다.

## 완료 기준

- [x] main의 로그에 비밀값·원문 이메일·태스크 내용이 남지 않는다(위 표)
- [x] 쿠버네티스 1.37 임시 클러스터에서 로그가 모이고, 재시작과 3분 장애에도 빠지지 않는다
- [x] 문서의 조회 예가 쓰는 필드가 실제로 받은 레코드에 있다
- [x] terraform fmt·validate·tflint·test 통과, 변이가 테스트를 실패시킨다(놓치는 하나는 아래에 적음)
- [ ] 실제 AWS에서 확인: 이 태스크의 범위가 아니다. 첫 배포 때 한다

## 대화 기록

> **사용자**: 좋아 계속하고싶어 이번엔 리퍅토링이 아니라 기존 기능의 성능 개선 또는 문제해결 그리고 사람 인지부하 고려된 코드 그리고 가독성과 확장성을 고려하도록 갸선하고싶다. 리팩토링이 아님 화면의 기능 변경은 없고 내부 동작이 달라져도됨 이때 작업 원칙과 코드 작성원칙은 리팩토링과 같음 내가 멈추라고 할때까지하자
>
> **사용자**: 주간한도 85프로까지 회차를 계속해라
>
> **Claude(개발)**: 설계에 동의합니다. 다만 한 곳은 원문과 달라 답이 필요하고, 두 값은 보태려고 합니다. main의 로그 재측정은 이 답과 상관없이 지금 시작합니다.
>
> **이견: 전송이 막혀도 수집기는 NotReady가 되지 않습니다.** Fluent Bit 5.2.2의 `/api/v2/health`는 `errors`와 `retries_failed` 두 수만 봅니다. `retries_failed`는 재시도를 포기할 때만 늘어납니다. `retry_limit: no_limits`는 포기하지 않습니다. [중략]
>
> **Claude(코디네이터)**: 이견을 받아들였고, scheduler.cap 60과 refresh_interval 10도 넣기로 했습니다. [중략]
>
> **Claude(개발)**: main 로그 재측정에서 민감한 값은 0건입니다. 구현을 시작합니다. [중략]

## 작업 로그

- 2026-12-22: 구현 전에 main의 로그를 다시 쟀다. 111개 상황에서 비밀값·원문 이메일·태스크 제목이 0건이었다.
- 2026-12-22: 실측용 가짜 서버를 두 번 고쳤다. 수집기의 CloudWatch 출력은 `tls`를 꺼도 TLS로 붙고, 켜는 값은 받지 않는다. 가짜 서버를 TLS로 바꾸고 인증서 확인만 껐다.
- 2026-12-22: 처음 쓴 `terraform test`는 가용 영역 조회가 가짜 키로 AWS에 나가 401을 받았다. 가용 영역과 VPC 모듈을 대역으로 바꿔 AWS를 부르지 않게 했다.
- 2026-12-22: T241이 머지된 main(1116d35)을 머지 커밋으로 받았다. 로그인·비밀번호 변경·계정 삭제 경로가 바뀌어 BFF 47개와 운영 빌드 8개 상황을 다시 쟀고 0건이었다(Actions run 50987602753). 웹 코드는 바뀌지 않아 웹 56개는 다시 재지 않았다.
- 2026-12-22: 측정과 실측에 쓴 임시 파일과 임시 워크플로는 모두 되돌렸다.
