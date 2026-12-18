# T209 — BFF Pod 종료 시간 예산을 렌더한 production 매니페스트로 검사한다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-18
- 완료: 2026-12-18

## 배경

BFF의 정상 종료(T056, `apps/bff/src/platform/shutdown.ts`)는 SIGTERM 뒤 `/ready` 503 → drain → SSE 닫기 → 처리 중 요청 대기 → 정리 순서다.
두 시간은 `apps/bff/src/platform/runtime-config.ts` `loadRuntimeConfig`가 정한다. drain은 `BFF_SHUTDOWN_DRAIN_DELAY_MS`(production 기본 5000ms,
그 밖 0), 요청 대기는 `BFF_SHUTDOWN_TIMEOUT_MS`(기본 20000ms)이고, env는 production overlay `configMapGenerator`(`bff-config`)에서 온다.

쿠버네티스는 grace가 지나면 남은 프로세스를 죽인다. `deploy/k8s/base/bff.yaml` `terminationGracePeriodSeconds: 40`과 두 앱 값의 관계는
주석으로만 적혀 있었다. 한쪽 파일만 바꾸면 요청 대기 도중 SIGKILL이 나도 아무것도 잡지 못했다.

근거(kubernetes/website `content/en/docs/concepts/workloads/pods/pod-termination.md`):

- 22~24행: "kubelet makes requests to the container runtime to attempt to stop the containers in the pod by first sending a TERM (aka. SIGTERM) signal, with a grace period timeout"
- 29행: "Once the grace period has expired, the KILL signal is sent to any remaining processes"
- 80~86행: preStop 훅은 grace 안에서 먼저 실행된다. 83행 "The default `terminationGracePeriodSeconds` setting is 30 seconds."

65회차 아키텍처 노트 "T209" 절이 설계다(시간 관계 후보를 여섯 단계로 나눈 1단계).

## 작업 내용

### 1. 입력: 렌더한 production overlay

소스 YAML만 읽으면 overlay 패치와 생성된 ConfigMap을 놓친다. 그래서 CI가 `kustomize build deploy/k8s/overlays/production`의 출력을 검사한다.
kustomize 버전은 Argo CD가 실제로 쓰는 버전으로 고정한다.

- Terraform `variables.tf` `argocd_chart_version` 기본값 `9.1.5` → argo-helm `argo-cd-9.1.5` 태그 `charts/argo-cd/Chart.yaml` `appVersion: v3.2.1`
  → argo-cd v3.2.1 `hack/tool-versions.sh` 15행 `kustomize5_version=5.7.0`.
- sha256 `0d98f06d6d2c2c0ff8923cc136a517af74aaa187f1b9f3e17ff370d0625ede84`. 세 곳의 값이 같다: kustomize 릴리스 `checksums.txt`
  (`kustomize_v5.7.0_linux_amd64.tar.gz`), argo-cd v3.2.1 `hack/installers/checksums/kustomize_5.7.0_linux_amd64.tar.gz.sha256`, 직접 받은 파일.
- 설치는 terraform·tflint와 같은 방식이다(공식 릴리스 + `sha256sum -c`).

### 2. 검사: `scripts/ci/check-bff-shutdown-budget.ts`

`bun scripts/ci/check-bff-shutdown-budget.ts <렌더 결과>`. 계산할 수 없는 입력은 거부한다(기본 거부).

1. `Deployment` `bff`가 정확히 하나, 그 안의 컨테이너 `bff`가 정확히 하나.
2. 컨테이너 `lifecycle.preStop`·`lifecycle.stopSignal`이 있으면 거부한다. preStop은 grace 안에서 먼저 돌고, stopSignal은 SIGTERM이 아닌 신호를 보낸다
   (앱은 SIGTERM·SIGINT만 듣는다, `apps/bff/src/index.ts` 164~165행). 둘 다 예산 계산이 달라지므로 검사를 넓히는 변경이 먼저 필요하다.
3. 유효 env를 쿠버네티스 규칙대로 만든다. 근거는 k8s.io/api v0.34.0 `core/v1/types.go`.
   - `Container.envFrom`: "When a key exists in multiple sources, the value associated with the last source will take precedence.
     Values defined by an Env with a duplicate key will take precedence." envFrom을 순서대로 넣고 env가 마지막에 덮는다.
   - `configMapRef`는 렌더 결과에서 같은 namespace·이름의 ConfigMap을 찾아 `data`를 쓴다. kustomize가 붙인 해시 이름(`bff-config-<hash>`)을
     Deployment도 함께 바꾸므로 참조를 그대로 따라간다. 0개·2개 이상이면 거부한다.
   - `EnvFromSource.prefix`: "Optional text to prepend to the name of each environment variable." 각 키 앞에 붙인다.
   - `secretRef`는 값이 저장소에 없어 읽지 않는다(한계).
   - env `valueFrom`은 값을 알 수 없어 거부한다.
   - env `value`에 `$(`가 있으면 거부한다. `EnvVar.Value`: "Variable references $(VAR_NAME) are expanded using the previously defined environment
     variables in the container and any service environment variables." 서비스 변수에 따라 값이 달라지므로 매니페스트만으로 정해지지 않는다.
     `$$(` 이스케이프도 함께 거부한다(기본 거부). 펼침은 `env.value`에만 일어나므로 ConfigMap 값의 `$(`는 그대로 앱 규칙이 판단한다.
4. 유효 env에 `NODE_ENV`가 없으면 거부한다. 매니페스트에 없으면 이미지 `ENV`(`apps/bff/Dockerfile` 24행 `NODE_ENV=production`)가 쓰이는데,
   렌더 결과만으로는 그 값을 확정할 수 없다(valueFrom 거부와 같은 이유). 검사가 미설정을 development(drain 0)로 계산하면
   실제 컨테이너(drain 5000)보다 짧게 잡아 거짓으로 통과한다(아키텍처 대조에서 찾음).
5. 앱 값은 유효 env로 `loadRuntimeConfig`를 그대로 호출해 얻는다. 기본값과 NODE_ENV 분기를 검사에서 다시 구현하지 않는다.
   `ConfigError`(예: NODE_ENV 규칙 밖 값)면 그 메시지로 실패한다.
6. 강제 종료까지의 grace 목록을 만든다. probe 실패로 재시작할 때도 같은 예산을 따른다.
   - pod spec `terminationGracePeriodSeconds`, 없으면 30초. k8s.io/api `PodSpec.TerminationGracePeriodSeconds`: "Defaults to 30 seconds."
   - 컨테이너 `livenessProbe`·`startupProbe`의 `terminationGracePeriodSeconds`가 있으면 목록에 더한다. 값이 없는 probe는 pod 값을 물려받으므로 더하지 않는다.
     근거: k8s.io/api v0.34.0 `Probe.TerminationGracePeriodSeconds` "Optional duration in seconds the pod needs to terminate gracefully upon probe failure. …
     If this value is nil, the pod's terminationGracePeriodSeconds will be used. Otherwise, this value overrides the value provided by the pod spec."
     kubernetes/website `content/en/docs/concepts/workloads/pods/probes.md` 263~264행(기본은 pod 값을 물려받음), 272~312행(probe 단위 값).
   - `readinessProbe`는 읽지 않는다. 같은 문서 312행 "Probe-level `terminationGracePeriodSeconds` **cannot** be set for readiness probes."
     readiness 실패는 재시작이 아니다(261행).
   - 어느 값이든 0 이상의 정수가 아니면 그 출처(pod·livenessProbe·startupProbe)를 적어 거부한다.
7. 관계: 목록의 모든 grace에 대해 `shutdownDrainDelayMs + shutdownTimeoutMs < grace × 1000`(엄격히 작다). 실패 메시지는 `::error file=...::`에
   NODE_ENV, 두 값과 각 출처(ConfigMap 이름, 컨테이너 env, `loadRuntimeConfig` 기본값), 넘지 못한 grace와 출처(`Deployment bff`, 쿠버네티스 기본값,
   `컨테이너 bff livenessProbe`·`startupProbe`)를 적는다. 성공하면 모든 grace와 가장 짧은 grace 기준 남는 시간을 출력한다.
   지금 렌더 결과는 probe 값이 없어 5000 + 20000 = 25000ms < 40000ms, 남는 15000ms다.

### 3. CI

`checks` job에서 `Install dependencies` 뒤(검사가 `apps/bff` 모듈을 import한다)에 kustomize 설치 → 테스트 → 렌더(`$RUNNER_TEMP/production.yaml`)
→ 검사 순서로 돈다. 렌더 실패도 job 실패다.

### 4. 문서·주석

- `docs/operations/deployment.md` "BFF Pod 종료 시간" 절: 종료 순서, 검사 위치, 남는 시간, kustomize 버전 맞추는 방법.
- 기존 주석 두 곳을 사실에 맞춘다. `bff.yaml` grace 주석에 CI 검사를 덧붙였고, `runtime-config.ts` `shutdownTimeoutMs` 주석은
  "terminationGracePeriodSeconds보다 짧게"를 "drain과 합해 … 짧게"로 고쳤다. 실제 관계가 합이기 때문이다.

### 기각한 대안

- 소스 YAML(`bff.yaml`, `kustomization.yaml`)을 직접 읽기: overlay 패치·생성기 결과를 다시 구현해야 하고, T196 한계와 같은 빈칸이 남는다.
- 검사에 앱 기본값(5000·20000)을 상수로 두기: 앱 기본값이 바뀌면 검사가 어긋난다. `loadRuntimeConfig`를 부른다.
- 정리 단계에 임의 여유값(예: 5초)을 두기: 앱이 이 단계에 상한을 두지 않아 근거 있는 값이 없다. 남는 시간을 출력하고 한계에 적는다.

### 나눈 단계 (시간 관계 후보 전체)

1. **T209**: BFF 종료 예산(이 태스크).
2. ingress 속성 파서를 `check-alb-request-validation.ts`에서 공유 모듈로 빼고 렌더 결과를 입력으로 받기(T196 한계 해소).
3. idle 관계: ALB idle(ingress) < BFF idle(유효 env), SSE ping < ALB idle·BFF idle.
4. 대상 해제 지연(ingress `deregistration_delay`)과 grace·drain의 관계.
5. 웹 종료: srvx 종료 시간 ↔ `web.yaml` grace·preStop.
6. 코드 상수끼리: sse-slots TTL > 2 × ping(bff 단위 테스트).

### 한계

- `bff-secrets`(secretRef)는 envFrom에서 `configMapRef` 뒤에 있어, 같은 키가 있으면 Secret 값이 이긴다. 값이 저장소에 없어 검사하지 못한다.
  Terraform `secrets.tf`가 넣는 키는 `DATABASE_URL`·`REDIS_URL`·`BFF_JWT_SECRET`·`BFF_EMAIL_HASH_SECRET`뿐이지만, `ignore_changes = [secret_string]`이라
  콘솔·CLI로 키를 더할 수 있다.
- 정리 단계(풀·Redis 닫기)에는 상한이 없다. 남는 시간 안에 끝난다는 보장은 이 검사가 하지 않는다.
- grace를 줄이는 경로는 보지 않는다. `PodSpec.TerminationGracePeriodSeconds` "May be decreased in delete request."(예: `kubectl delete --grace-period`).
  노드 압박 축출도 Pod의 grace를 쓰지 않는다(kubernetes/website `node-pressure-eviction.md` 26행: hard 임계값이면 "the kubelet uses a `0s` grace period",
  soft 임계값이면 kubelet `evictionMaxPodGracePeriod`).
- 이미지 `STOPSIGNAL`은 보지 않는다. `apps/bff/Dockerfile`에는 지금 `STOPSIGNAL`이 없다(pod-termination.md 27~28행: 런타임이 이미지 STOPSIGNAL을 TERM 대신 보낼 수 있다).
- 이미지 `ENV`는 보지 않는다. 지금 `apps/bff/Dockerfile`의 `ENV`는 `NODE_ENV`와 `NODE_EXTRA_CA_CERTS`뿐이고, `NODE_ENV`는 매니페스트에 있어야 한다
  (없으면 이 검사가 실패한다). 이미지에 종료 키(`BFF_SHUTDOWN_*`)를 넣으면 매니페스트에 없는 동안 그 값이 쓰이지만 이 검사는 앱 기본값으로 계산한다.
- 클러스터에 따로 있는 ConfigMap은 보지 않는다. `configMapRef`가 렌더 결과에 없으면 `optional: true`여도 거부한다.
- ConfigMap `binaryData`는 보지 않는다(`data`만 env가 된다).

## 완료 기준

- [x] `scripts/ci/check-bff-shutdown-budget.test.ts`(bun:test, 스크립트를 프로세스로 실행) 49 pass.
  - 통과 8행: 지금 렌더 모양, grace 없음 + 앱 기본값(기본 30초), 경계 바로 위(grace 26), NODE_ENV=development(결과가 `loadRuntimeConfig({ NODE_ENV: 'development' })`와 같음),
    envFrom 뒤 ConfigMap이 이김(짧은 값), env가 ConfigMap을 덮음(짧은 값), prefix 때문에 다른 키가 됨, secretRef 무시.
  - 예산 거부 8행: grace 20, 경계(25000 = 25 × 1000), grace 없음 + 요청 대기 25000, ConfigMap 요청 대기 35000, ConfigMap drain 25000,
    env가 ConfigMap을 덮어 넘김, envFrom 뒤 ConfigMap이 이김(긴 값), prefix를 붙여야 앱 키가 됨.
  - 계산 불가 거부 23행: preStop, stopSignal, Deployment 0개·2개, 컨테이너 bff 없음, ConfigMap 없음·2개·다른 namespace, valueFrom,
    `$(`·`$$(`, ConfigMap 값의 `$(`는 앱 규칙이 거부, NODE_ENV 없음, NODE_ENV 규칙 밖, grace 문자열·소수·음수, ConfigMap 값이 문자열 아님,
    envFrom·env가 배열 아님, envFrom 항목이 configMapRef·secretRef 아님(prefix만), 깨진 YAML, 인자 없음.
  - 값 없는 env 통과 1행: ConfigMap 요청 대기 35000 + env 항목에 value 없음 → 빈 문자열이 덮어 앱 기본값 20000(출처 `컨테이너 env BFF_SHUTDOWN_TIMEOUT_MS`).
  - grace 목록 9행: probe 값이 예산보다 큼(통과, 모든 grace와 가장 짧은 grace 기준 남는 시간), 값 없는 probe는 pod 값 물려받음(pod 31초, 30500ms 통과),
    livenessProbe 10·startupProbe 10 거부(걸린 probe만 적음), probe 45 + pod 20 거부(pod만 적음), 둘 다 걸리면 둘 다 적음,
    probe grace 문자열·음수·소수 거부(출처 포함).
- [x] 검사 변이 32개가 모두 1개 이상 실패한다(작업 로그).
- [x] CI에서 kustomize 5.7.0 설치(sha256 확인)·렌더·검사가 성공한다.
- [x] 바꾸지 않을 쪽: 매니페스트 값·앱 동작은 그대로(주석 두 줄만 바뀜), 기존 CI 단계 그대로.

## 대화 기록

> **사용자**: 10개회차를 더 진행해보자

## 작업 로그

- 2026-12-18: 아키텍처 설계(65회차 PR 2). 개발이 세 가지를 보탰고(envFrom `prefix`, env 값 `$(` 거부, `lifecycle.stopSignal` 거부)
  아키텍처가 받아들였다(`$(`는 `env.value`에만, `$$(`도 기본 거부로 메시지에 이유).
- 2026-12-18: 구현. 로컬에서 kustomize 5.7.0으로 production overlay를 렌더해 검사가 통과하는 것을 확인했다(15개 리소스,
  `bff-config-b9hbmt7f5b`). 테스트 34 pass, biome check 통과, 두 스크립트 tsc(apps/bff tsconfig, strict) 통과.
- 2026-12-18: 검사 변이 18개 모두 실패(스크립트는 저장소 밖).

  | 변이 | 실패 수 |
  | --- | --- |
  | M1 엄격 `<`를 `≤`로 | 6 |
  | M2 env 우선순위 뒤집기 | 2 |
  | M3 envFrom 순서 뒤집기 | 2 |
  | M4 grace 기본 30 제거 | 2 |
  | M5 preStop 검사 제거 | 1 |
  | M6 stopSignal 검사 제거 | 1 |
  | M7 Deployment 개수 검사 제거(0개만 거부) | 1 |
  | M8 prefix 무시 | 2 |
  | M9 `$(` 검사 제거 | 2 |
  | M10 configMapRef 대상 없음 검사 제거 | 1 |
  | M11 valueFrom 검사 제거 | 1 |
  | M12 namespace 비교 제거 | 1 |
  | M13 grace 정수 검사 제거 | 3 |
  | M14 env 무시 | 5 |
  | M15 grace ×1000 빠짐 | 8 |
  | M16 앱 기본값 재구현(drain 5000 고정) | 2 |
  | M17 컨테이너 개수 검사 제거 | 1 |
  | M18 ConfigMap 중복 허용 | 1 |
- 2026-12-18: PR #221 첫 커밋 CI: `checks` job 성공. kustomize `kustomize.tar.gz: OK`·`v5.7.0`, 테스트 34 pass, 렌더 결과 검사 통과
  (`NODE_ENV production(ConfigMap bff-config-b9hbmt7f5b)`, 5000 + 20000 = 25000ms, grace 40초, 남는 15000ms).
  https://github.com/load28/tooday/actions/runs/50276425633/job/155071447284
- 2026-12-18: 렌더부터 검사까지 끝까지 변이(로컬, CI와 같은 kustomize 5.7.0). 둘 다 실패하고, 되돌린 뒤 diff 없음.

  | 변이 | 바꾼 것 | 결과 |
  | --- | --- | --- |
  | C1 | production `configMapGenerator`에 `BFF_SHUTDOWN_TIMEOUT_MS=40000` | 실패: 5000 + 40000 = 45000ms, grace 40초. 생성기 해시가 바뀐 이름(`bff-config-46m2dhm495`)을 Deployment 참조로 따라갔다 |
  | C2 | `bff.yaml` `terminationGracePeriodSeconds: 20` | 실패: 5000 + 20000 = 25000ms, grace 20초 |
- 2026-12-18: 아키텍처 대조 반영. 매니페스트에 `NODE_ENV`가 없으면 검사는 development(drain 0)로 계산하지만 실제 컨테이너는 이미지
  `ENV NODE_ENV=production`으로 drain 5000이라, ConfigMap에서 `NODE_ENV`를 지우고 grace 21이면 검사는 통과(0 + 20000 < 21000)하고 실제는 넘는다
  (25000 ≥ 21000). 유효 env에 `NODE_ENV`가 없으면 거부하고, 이전 통과 행("NODE_ENV 없음 → 개발 기본값")을 거부 행으로 바꿨다.
  `loadRuntimeConfig`를 그대로 쓰는지는 `NODE_ENV=development` 통과 행이 고정한다. 테스트 35 pass, 변이 M19(NODE_ENV 없음 검사 제거) 실패, 나머지 18개도 그대로 실패.
- 2026-12-18: 리뷰 반영 두 가지(아키텍처 결정 "검사"). 첫째, probe 단위 grace. `livenessProbe`·`startupProbe`의 `terminationGracePeriodSeconds`는
  probe 실패 재시작 때 pod 값을 덮으므로(예: pod 40초 + liveness 10초면 재시작 때 10초 뒤 SIGKILL) grace 목록에 넣고 모두 같은 관계로 검사한다.
  거부 대신 검사로 간 이유: probe 값은 렌더 결과로 확정되는 정수라 계산할 수 있다. 둘째, 리뷰가 찾은 살아남는 변이 R7~R10에 맞춰 행을 더했다
  (값 없는 env 통과, ConfigMap 값 문자열 아님, envFrom·env 배열 아님, configMapRef·secretRef 아닌 envFrom 항목). 테스트 49 pass, 변이 32개 모두 실패.
  기존 M1·M4·M13·M15는 바뀐 코드에 맞춰 패턴만 옮겼다(M4는 "기본 30 대신 0").

  | 변이 | 실패 수 |
  | --- | --- |
  | P1 probe grace 읽지 않음 | 4 |
  | P2 livenessProbe 빼기 | 5 |
  | P3 startupProbe 빼기 | 4 |
  | P4 값 없는 probe에 기본 30 | 2 |
  | P5 probe가 있으면 pod 값 검사 안 함 | 2 |
  | P6 probe grace 정수 검사 없이 숫자로 | 7 |
  | P7 걸린 것 대신 모든 grace를 오류에 적기 | 4 |
  | P8 남는 시간을 pod grace 기준으로 | 1 |
  | P9 grace 오류에 출처 빠짐 | 6 |
  | R7 ConfigMap 값 문자열 검사 제거 | 1 |
  | R8 값 없는 env 항목 무시 | 1 |
  | R9 배열 아니면 빈 목록 | 2 |
  | R10 configMapRef 없는 envFrom 항목 건너뜀 | 1 |
