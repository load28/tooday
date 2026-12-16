# T196 — ALB가 RFC 7230을 지키는 요청만 Pod에 넘긴다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-16
- 완료: 2026-12-16

## 배경

`deploy/k8s/overlays/production/ingress.yaml`의 `alb.ingress.kubernetes.io/load-balancer-attributes`에 desync 완화 모드가 없어
ALB는 AWS 기본값 `defensive`로 돈다.

- AWS "Edit attributes for your Application Load Balancer" Desync mitigation mode: 요청을 Compliant·Acceptable·Ambiguous·Severe로
  나눈다. `defensive`는 Acceptable과 Ambiguous를 대상까지 넘기고(Ambiguous는 넘긴 뒤 클라이언트·대상 연결을 닫는다) Severe만 막는다.
  `strictest`는 Compliant만 넘기고 나머지는 막는다 — "switch to strictest mode to ensure that your application receives only requests
  that comply with RFC 7230". RFC 7230을 지키지 않는 요청이 오면 `DesyncMitigationMode_NonCompliant_Request_Count`가 오른다.
- ELB API `LoadBalancerAttribute`: `routing.http.desync_mitigation_mode`는 `monitor`·`defensive`·`strictest`, 기본 `defensive`.
- 대상은 Bun HTTP 서버다. 앞단(ALB)과 대상(Bun)이 경계가 애매한 요청을 다르게 나눠 읽으면 요청 밀반입(desync)이 생긴다.
  `defensive`에서는 Ambiguous 요청이 Bun 파서까지 간다.
- 사용자가 보안 검토 뒤 회차 후보로 넣었다(대화 기록). 59회차 아키텍처가 후보 평가 기준대로 검토해 적용으로 판정했다.

tooday 영향(아키텍처 평가, 59회차 노트):

- ALB를 지나는 요청은 브라우저의 웹 페이지 요청과 BFF `fetch`·`EventSource`다. SSR은 클러스터 안 `http://bff`(`BFF_INTERNAL_URL`)로
  가서 ALB를 지나지 않는다. ALB 헬스체크는 리스너로 들어오는 요청이 아니다.
- 표준에서 벗어난 봇·오래된 HTTP 라이브러리, 같은 상위 도메인의 다른 서비스가 굽는 비ASCII 쿠키는 400이 될 수 있다.
  프로덕션은 아직 첫 배포 전이라 지금 바꿔도 끊기는 사용자가 없고, 이후는 위 지표로 본다.

## 작업 내용

- `ingress.yaml`: `load-balancer-attributes` 값 끝에 `routing.http.desync_mitigation_mode=strictest`를 붙인다. 한 줄 그대로다.
  - AWS Load Balancer Controller v2.8 주석 문서: 이 주석은 `k1=v1,k2=v2` 형식(stringMap)이고, MergeBehavior는 Exclusive이며
    "Only attributes defined in the annotation will be updated". 그래서 이 키를 주석에서 지워도 ALB는 `defensive`로 돌아가지 않는다.
    되돌리려면 `=defensive`를 적어야 한다. deployment.md에 이 문장을 남긴다.
- `scripts/ci/check-alb-request-validation.ts`(새): `bun`으로 돈다. 검사 대상 경로는 인자로 받고 기본은 production `ingress.yaml`이다.
  1. 파일에서 주석 키 `alb.ingress.kubernetes.io/load-balancer-attributes`(따옴표로 감싼 키 포함) 줄이 정확히 하나인지 텍스트로 센다.
     같은 YAML 키가 두 번이면 Bun YAML 파서는 오류 없이 뒤 값만 남긴다(실측). 파서로는 앞 값을 볼 수 없어 이 검사는 텍스트로 둔다.
  2. 값은 `Bun.YAML.parse`로 읽는다. 따옴표 값이 여러 줄에 걸치면 YAML은 한 문자열로 접는다(실측: `'x=1,⏎  y=2'` → `"x=1, y=2"`).
     줄 단위로 읽으면 둘째 줄부터를 놓친다.
  3. 값을 `,`로 나누고 각 항목을 첫 `=`에서 키와 값으로 나눠 앞뒤 공백을 뗀다. 같은 키가 두 번 이상이면 실패한다.
  4. 필수 쌍 `routing.http.desync_mitigation_mode=strictest`, `routing.http.drop_invalid_header_fields.enabled=true`가 없으면 실패한다.
  - 실패는 `::error file=<경로>::<이유>` 형식으로 찍고 exit 1, 통과는 한 줄.
- `.github/workflows/test.yml`: `Dockerfile base images (Dependabot)` 다음에 `ALB request validation (ingress)` 단계로 돌린다.
  setup-bun 다음이라 의존성 설치 없이 돈다(`node:fs`와 `Bun.YAML`만 쓴다).
- `docs/operations/deployment.md`: "필수 운영 설정" 표에 ALB 두 속성 행, 그 아래 CI 검사와 주석에서 지워도 값이 남는다는 문장,
  "경보 권장" 첫 줄에 `DesyncMitigationMode_NonCompliant_Request_Count` 증가. `strictest`는 Compliant 아닌 분류를 모두 막으므로
  이 수가 ALB가 막은 요청 수다.

검사 범위:

- `ingress.yaml` 소스만 읽는다. kustomize 오버레이 패치로 이 주석을 덮는 경우는 보지 않는다. 지금 production `kustomization.yaml`의
  패치 대상은 Service `bff`·`web`, NetworkPolicy `bff-ingress`뿐이다.
- 항목의 앞뒤 공백을 떼는 것은 이 검사의 읽기 방식이다. 컨트롤러가 공백을 어떻게 다루는지는 소스를 읽지 못해 확인하지 않았다
  (GitHub 페이지를 읽는 도구가 한도에 걸림). 그래서 `ingress.yaml` 값은 공백 없이 한 줄로 둔다.

기각한 대안:

- grep으로 주석 줄 하나만 읽는 bash 검사(설계 시제품): 여러 줄로 접힌 값의 둘째 줄부터를 보지 못한다. 실측 V6a(둘째 줄의
  strictest를 없다고 실패)와 V6b(둘째 줄의 중복 `monitor`를 놓치고 통과).
- `idle_timeout.timeout_seconds=60`도 필수 쌍에 넣기: 요청 검증이 아니라 SSE ping 25초 < ALB 유휴 < BFF keep-alive 75초 관계에
  달린 값이라 PR 목적이 하나 더 생긴다. 다음 후보로 넘긴다(59회차 아키텍처 판단).
- 설명 주석을 `ingress.yaml`에 넣기: 설명은 이 문서와 deployment.md에 둔다.

## 완료 기준

- [x] `ingress.yaml`에 `routing.http.desync_mitigation_mode=strictest`
- [x] 검사가 main(b8f5f5b) 상태에서 실패하고 이 변경에서 통과한다
- [x] 입력 변이 13개가 기대대로 끝나고, 검사 자체를 절반만 고친 변이 5개가 각각 입력 변이 하나 이상에서 틀린다
- [x] biome, tsc(strict, @types/bun) 통과
- [ ] 머지 뒤: Argo 동기화 다음 `aws elbv2 describe-load-balancer-attributes`에 `strictest`, 첫 트래픽 뒤 NonCompliant 지표 확인

## 대화 기록

> **사용자**: 2번 뭔 내용이ㅑ?
>
> **Claude**: 로드밸런서(ALB)가 "애매하게 생긴 HTTP 요청"을 얼마나 엄하게 막을지 정하는 설정입니다.
>
> - **막으려는 공격:** HTTP desync(요청 밀반입)입니다. 공격자가 요청 경계를 애매하게 만들면 ALB와 뒤쪽 서버가 요청을 서로 다르게 나눠 읽습니다. 그 틈에 다른 사용자의 요청에 끼어들 수 있습니다.
> - **지금 상태:** AWS 기본값 defensive입니다. 위험한 요청은 막고, 애매한 요청은 통과시킨 뒤 연결을 닫습니다. 지금 ingress에 따로 적은 값이 없어서 이 기본값을 씁니다.
> - **strictest로 바꾸면:** 표준에 맞는 요청만 통과합니다. 대신 표준에서 조금 벗어난 오래된 클라이언트나 도구의 요청도 막힐 수 있습니다.
>
> 보안 검토에서는 "필요하면 strictest로"라는 선택지로 남겼습니다. 정정할 것이 하나 있습니다. 앞에서 배포 쪽 설정이라 미민님 몫이라고 했는데, 이 값은 저장소의 ingress 설정 한 줄로 바꿀 수 있습니다. 그래서 원하시면 다음 회차 후보로 넣어 검토할 수 있습니다.
>
> 근거는 AWS 문서 "Edit attributes for your Application Load Balancer"의 Desync mitigation mode 항목입니다.
>
> **사용자**: 회차 후보로 넣어줘
>
> **Claude**: ALB desync 모드 strictest를 회차 후보에 넣었습니다. 다음 회차를 시작하면 아키텍처가 다른 후보와 같은 기준으로 검토합니다.
>
> **사용자**: 회차 5개만 더 진행해보자

## 작업 로그

- 2026-12-16: `ingress.yaml`에 strictest, 검사 스크립트·test.yml 단계·deployment.md 추가. 로컬 Bun 1.4.4로 검증했다.
  - 검사: main 상태 exit 1(`routing.http.desync_mitigation_mode=strictest가 있어야 한다(지금: 없음)`), 이 변경 exit 0.
  - 입력 변이(모두 기대대로): strictest→defensive, drop_invalid 쌍 삭제, 같은 키 `monitor`를 뒤에·앞에 추가, 주석 키 줄 두 개(뒤 줄만
    맞고 앞 줄 `monitor` 포함), 철자 `stricest`, 주석 처리 → 실패. 여러 줄로 접힌 값에서 strictest가 둘째 줄 → 통과, 둘째 줄에
    중복 `monitor` → 실패. 따옴표로 감싼 키 → 통과.
  - 검사 변이: 중복 검사 제거 → `monitor`가 앞에 있는 중복을 통과시킴. 줄 수 검사 제거 → 앞 줄 `monitor`를 놓침. 공백 떼기 제거,
    값을 첫 줄에서만 읽기 → 접힌 값 두 경우를 틀림. 필수 쌍에서 drop_invalid 제거 → 그 쌍 삭제를 통과시킴.
  - `bunx biome check`, `tsc --strict --types bun` 통과.
