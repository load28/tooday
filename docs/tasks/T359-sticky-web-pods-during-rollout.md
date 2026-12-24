# T359 — 문서와 그 문서의 파일을 같은 웹 Pod에서 받게 한다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-25
- 완료: 2026-12-25

## 배경

웹의 스크립트와 스타일은 이름에 내용의 해시가 들어가고, Pod는 자기 빌드의 파일만 가진다. 롤링 배포(`deploy/k8s/base/web.yaml`의 `maxSurge: 1`, `maxUnavailable: 0`)
중에는 옛 Pod와 새 Pod가 함께 요청을 받는다. ALB가 문서는 새 Pod에, 파일은 옛 Pod에 물으면 404다. 진입 스크립트가 404면 화면이 보여도 입력을 받지 않는다.

## 작업 내용

목적 하나: **웹을 롤링 배포하는 동안 브라우저가 문서와 그 문서의 파일을 같은 Pod에서 받게 해, 두 버전이 섞일 때의 404를 줄인다.** 앱의 코드와 화면은 그대로다.

production overlay의 `web` Service에 대상 그룹 속성을 적는다. 렌더 결과에서 바뀌는 것은 이 주석 한 줄이고, 로컬 overlay의 렌더는 전과 같다.

```
deregistration_delay.timeout_seconds=30,stickiness.enabled=true,stickiness.type=lb_cookie,stickiness.lb_cookie.duration_seconds=60
```

- **`web`에만 켠다.** Ingress에 적으면 BFF의 대상 그룹에도 걸린다. BFF는 어느 Pod에 물어도 답이 같고, 붙여 두면 API와 SSE의 부하만 쏠린다.
- **대상 해제 지연도 함께 적는다.** Service의 주석은 Ingress의 같은 주석을 합치지 않고 통째로 대신한다. 다른 이름의 주석(헬스체크, `target-type`)은 그대로 이어받는다.
- **60초인 까닭.** 문서와 파일을 받는 동안만 붙어 있으면 된다. ALB는 요청마다 만료를 다시 센다. 길면 HPA가 늘린 Pod로 옮겨 가는 것이 늦다.

### CI 검사 `check-web-stickiness.ts`

컨트롤러처럼 Ingress와 Service의 주석을 이름마다 하나로 고른 뒤(Service가 이긴다), Ingress가 가리키는 서비스마다 본다.

- `web`은 켜져 있고 `lb_cookie`, 60초, `target-type`이 `ip`다. 다른 서비스는 꺼져 있다.
- Ingress에 적은 대상 그룹 속성이 모든 서비스에 같은 값으로 걸린다.

값을 나누는 규칙과 형식 오류(쉼표로 끝남, 같은 키 두 번, `키=값`이 아님)는 `check-alb-request-validation.ts`에 있던 것을 `alb-annotation.ts`의 `readAttributes`로 옮겨 함께 쓴다. 그 검사의 결과와 문구는 그대로다.

### 설계와 다른 것

- 설계의 검사는 `web` Service의 주석만 봤다. BFF에 켜도, `web` Service의 `target-type`만 `instance`로 바꿔도 통과했다. 실제로 걸릴 값을 서비스마다 보게 했다.
- 설계는 주석 한 줄을 지우면 되돌아간다고 봤지만 그렇지 않다. 컨트롤러는 적힌 속성만 바꾼다. 끄는 방법을 [deployment.md](../operations/deployment.md)의 "롤링 배포 중의 웹 파일"에 적었다.

### 기각한 대안 (설계)

| 방법 | 까닭 |
| --- | --- |
| 파일을 배포 전에 S3와 CDN에 올리기 | 남는 틈까지 막아 가장 완전하다. 버킷, 배포판, 올리는 단계와 AWS 설정이 있어야 해 따로 다룬다 |
| 이미지에 앞 배포의 파일도 넣기 | 새 문서를 받고 옛 Pod에 물을 때의 404가 남고, 빌드가 앞 배포에 기댄다 |
| 진입 스크립트를 못 받으면 문서를 새로 열기 | 혼자서는 다시 섞일 수 있다. 고정 세션 위에 얹으면 남는 틈을 메울 수 있어 따로 다룬다 |
| 한꺼번에 바꾸는 배포(블루/그린) | 바꾸기 직전에 받은 문서의 파일은 여전히 404다 |

## 근거

- 고정 세션의 동작: [AWS, Sticky sessions](https://docs.aws.amazon.com/elasticloadbalancing/latest/application/sticky-sessions.html). 요청마다 쿠키의 만료를 다시 세고, 대상이 빠지거나 비정상이면 새 대상을 골라
  쿠키를 바꾼다. 시간은 1초에서 7일까지다. ALB는 `AWSALB`와 함께 `AWSALBCORS`를 늘 보낸다.
- 주석의 자리와 우선순위: [AWS Load Balancer Controller, Ingress annotations](https://kubernetes-sigs.github.io/aws-load-balancer-controller/latest/guide/ingress/annotations/). "Annotations applied to Service have higher priority over
  annotations applied to Ingress". 고정 세션에는 `target-type: ip`가 필요하다.
- 컨트롤러 v3.8.0 소스(`deploy/terraform/addons.tf`의 차트 버전. Go 모듈 프록시에서 받아 읽었다, 커밋 `970f67cb772f`):
  - `pkg/ingress/model_build_target_group.go`의 `buildTargetGroupSpec`이 `MergeStringMap(svc.Annotations, ing.Ing.Annotations)`로 이름마다 Service의 값을 먼저 고른다.
  - 같은 파일의 `buildTargetGroupName`이 쓰는 값에도, `pkg/deploy/elbv2/target_group_synthesizer.go`의 `isSDKTargetGroupRequiresReplacement`에도 속성이 없다. 그래서 돌고 있는 대상 그룹을 새로 만들지 않는다.
  - `pkg/deploy/elbv2/target_group_attributes_reconciler.go`가 적힌 속성 중 값이 다른 것만 `ModifyTargetGroupAttributes`로 바꾼다. 지운 속성은 건드리지 않는다.
- 쿠키: 앱의 쿠키는 API 호스트의 것이고 이름이 겹치지 않는다. ALB의 쿠키는 웹 호스트에만 실린다. 문서는 `Cache-Control: no-store`라 쿠키가 캐시된 문서에 남지 않는다.
  SSR은 받은 쿠키를 BFF에 넘기므로(`apps/web/src/app/ssr-headers.ts`) 이 두 쿠키도 함께 가지만 BFF는 자기 이름의 쿠키만 읽는다.

## 확인한 것

**두 버전이 섞인 때**([실행](https://github.com/load28/tooday/actions/runs/51674377675)). CI에서 운영 빌드 둘을 Node로 켜고, 그 앞에 테스트 프록시를 두어 실제 Chrome으로 `/login`을 열었다. **ALB로 잰 것이 아니다.**
두 빌드의 파일 9개 가운데 이름이 같은 것은 2개다. 방식마다 쿠키와 캐시를 비우고 30번 열어 1.5초 안에 되는지 봤다. 괄호는 설계가 먼저 잰 값이다.

| 프록시 | 화면이 보임 | 입력을 받음 | 404 |
| --- | --- | --- | --- |
| 요청마다 두 Pod 중 하나(지금) | 12/30 | 9/30 (5/30) | 161 (152) |
| 쿠키로 같은 Pod에 붙임(이 변경의 방식) | 30/30 | 30/30 | 0 |
| 붙였지만 문서를 준 Pod가 바로 빠짐(남는 틈) | 30/30 | 0/30 | 238 (239) |

프록시는 요청을 반반으로 나눴다. 실제 배포에서 섞이는 비율은 때마다 다르다. 마지막 줄은 문서를 준 직후에 늘 빠지게 한 것이라, 배포 중 모두가 겪는 비율이 아니다.

**설정과 검사의 변이**([실행](https://github.com/load28/tooday/actions/runs/51674194943)). 매니페스트를 틀리게 바꾼 14개는 렌더 검사가, 검사를 무디게 바꾼 20개는 테스트가 모두 잡는다. main의 렌더는 거부한다.

- 매니페스트: 주석이 없거나 이름에 오타, 끔, 앱 쿠키, 시간이 빠지거나 키에 오타, 해제 지연이 빠짐, BFF에도 켬, BFF에만 켬, `web` 대신 Ingress에 켬,
  `web`이나 Ingress의 `target-type`이 `instance`, Ingress에만 속성을 더함, Ingress의 해제 지연만 바꿈.
- 검사: 값 셋을 각각 안 봄, 다른 서비스를 안 봄, 모든 서비스에 요구함, Ingress의 속성을 안 지킴, 주석을 합치지 않거나 거꾸로 합침, `target-type`·`defaultBackend`·네임스페이스를 안 봄, 형식 오류를 안 봄 등.

## 대가와 한계

- **404가 없어지는 것은 아니다.** 문서를 준 Pod가 파일을 다 주기 전에 대상에서 빠지면 ALB는 다른 Pod로 보낸다. 옛 Pod가 하나 빠질 때마다 그 직전에 문서를 받은 사람이 해당한다.
- **실제 EKS와 ALB에서는 재지 않았다.** 위의 표는 테스트가 만든 프록시로 잰 것이다. ALB의 동작은 문서로, 컨트롤러의 동작은 소스로 확인했다. 첫 배포 뒤 볼 것을 `deployment.md`에 적었다.
- AWS 문서는 고정 세션의 요구 사항으로 가용 영역마다 정상 대상 하나를 든다. 우리는 가용 영역이 셋(`deploy/terraform/main.tf`)이고 웹 Pod는 최소 둘이다. 빈 영역이 있을 때 붙는 것이 달라지는지는 문서에서 찾지 못했다.
- 쿠키를 막은 브라우저와 마지막 요청에서 60초가 지난 탭은 전과 같다.
- 브라우저가 웹 호스트에 쿠키 둘을 더 보낸다. 개인정보 안내에 쿠키를 적게 되면 함께 적어야 한다.
- 검사는 렌더 결과만 본다. 필요한 값이 맞으면, 거기에 더 적은 모르는 속성은 잡지 못한다. AWS가 거부하면 컨트롤러의 조정이 실패한다.

## 완료 기준

- [x] 렌더한 production overlay에서 `web`의 대상 그룹에만 고정 세션이 켜지고, 다른 자원과 로컬 overlay는 전과 같다
- [x] 끄거나, 다른 서비스에 켜거나, 시간이나 해제 지연을 빠뜨리면 CI가 실패한다
- [x] 막지 못하는 때와 끄는 방법을 운영 문서에 적는다
- [x] typecheck, scripts 테스트, Biome 통과(PR의 CI)

## 대화 기록

> **사용자**(2026-12-12): 좋아 계속하고싶어 이번엔 리퍅토링이 아니라 기존 기능의 성능 개선 또는 문제해결 그리고 사람 인지부하 고려된 코드 그리고 가독성과 확장성을 고려하도록 갸선하고싶다. 리팩토링이 아님 화면의 기능 변경은 없고 내부 동작이 달라져도됨 이때 작업 원칙과 코드 작성원칙은 리팩토링과 같음 내가 멈추라고 할때까지하자
>
> **사용자**(2026-12-24): 주간 한도기 다찰때까지 회차진행해

> **Claude(코디네이터, 설계 전달)**: load28/tooday의 114회차 T359를 개발해 주세요. PR을 열고 CI가 초록인 것까지가 이 세션의 일이고, 리뷰와 머지는 다른 세션이 합니다. [중략]
>
> 목적 하나: 웹을 롤링 배포하는 동안 브라우저가 문서와 그 문서의 파일을 같은 Pod에서 받게 해, 두 버전이 섞일 때의 404를 줄입니다. 웹의 ALB 대상 그룹에만 고정 세션을 60초로 켜고 CI가 그 설정을 확인합니다. 화면은 그대로입니다. 실제 AWS에는 아무것도 적용하지 않습니다.
>
> [중략] 특히 확인할 것: 주석(annotation)이 웹 Service나 Ingress의 맞는 자리에 있어 API와 SSE의 대상 그룹에는 걸리지 않는지, 운영과 로컬 구성 모두에서 렌더한 결과가 맞는지, 기존 검사(check-alb-request-validation 등)와 어긋나지 않는지, 쿠키 이름과 속성이 앱의 쿠키나 문서의 캐시 정책과 부딪치지 않는지, 이미 돌고 있는 대상 그룹에 설정을 바꿀 때 대상 그룹이 새로 만들어지지 않는지.
>
> 구현합니다. CI 검사는 컨트롤러가 값을 읽는 규칙과 같게 하고, 절반만 고친 변이(다른 서비스에 켬, 시간 빠짐, 오타, 값을 끔)에서도 실패하게 테스트합니다. [중략]

> **Claude(개발)**: T359 설계에 동의하고 구현을 시작합니다. 이견은 둘이고, CI 검사와 문서 문장에만 걸립니다. [중략]
>
> - **이견 1:** 시안의 검사는 BFF에 고정 세션을 켜도, `web` Service의 `target-type`만 `instance`로 바꿔도 통과합니다. 그래서 컨트롤러처럼 두 주석을 합친 값을 Ingress가 가리키는 서비스마다 보고, `web`만 켜져 있고 60초인지 확인하겠습니다.
> - **이견 2:** 설계의 "주석 한 줄을 지우면 된다"는 맞지 않습니다. 컨트롤러는 적힌 속성만 바꾸므로 지워도 켜진 채 남고, 끄려면 `stickiness.enabled=false`를 적어야 합니다. [중략]

> **Claude(코디네이터)**: 이견 둘 모두 동의합니다. 아키텍처에도 전합니다. Service 주석이 Ingress의 같은 주석을 통째로 대신한다면, Ingress에 이미 적힌 대상 그룹 속성(예: 등록 해제 대기 시간)이나 다른 주석이 `web`에서 빠지지 않는지 렌더 결과로 확인하고 검사에도 넣어 주세요. 끄는 방법(`stickiness.enabled=false`)은 운영 문서의 되돌리기에 적어 주세요.

## 작업 로그

- 2026-12-25: 설계에 동의해 구현하고, 검사를 서비스마다 실제로 걸릴 값을 보게 넓혔다. 두 버전이 섞인 때의 측정, 렌더 비교, 변이는 CI의 임시 커밋으로 하고 되돌렸다.
