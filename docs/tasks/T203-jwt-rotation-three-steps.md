# T203 — JWT 서명 키 회전 절차를 deployment.md 3단계 하나로 통일하고, 단계별 설정 쌍을 테스트로 고정한다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-16
- 완료: 2026-12-16

## 배경

계획된 JWT 서명 키 회전 절차가 운영 문서 두 곳에서 서로 반대였다(main 06952d9).

- `docs/security/incident-response.md` 1.1 "계획된 회전": `BFF_JWT_SECRET_PREVIOUS`에 옛 키, `BFF_JWT_SECRET`에 새 키를 한 번에 넣고 재배포한다. "사용자는 끊기지 않는다"고 적었다.
- `docs/operations/deployment.md` "JWT 서명 키 회전 (2단계)": 새 키를 `PREVIOUS`에 먼저 넣는 3단계다. 한 번에 바꾸면 "롤링 중 옛 Pod가 새 키 토큰을 검증하지 못해 401이 반복된다"고 적었다. 제목은 "(2단계)"인데 단계는 셋이었다.

코드 기준으로는 deployment.md가 맞다. `apps/bff/src/modules/auth/access-token.ts`는 현재 키로만 서명하고 `[현재, 이전]`으로 검증한다. 한 번에 바꾸면 롤링 중 옛 Pod(현재 키 = 옛 키, 이전 키 없음)가 새 Pod의 새 키 토큰을 검증하지 못한다.

두 가지가 더 모호했다.

- 3단계 대기("액세스 토큰 수명(기본 15분)이 지나면")가 언제부터인지 없었다. 검증은 `exp + DEFAULT_CLOCK_SKEW_SECONDS(5) <= floor(now/1000)`이면 거부한다(`access-token.ts`). 서명은 `exp = floor((발급 ms + BFF_ACCESS_TTL_MS)/1000)`이다.
- "롤아웃이 끝난 뒤"의 뜻. `kubectl rollout status`는 종료 중인 옛 Pod를 기다리지 않는다.
  - kubectl 소스 `pkg/polymorphichelpers/rollout_status.go` `DeploymentStatusViewer.Status`는 `Status.Replicas > Status.UpdatedReplicas`일 때만 "old replicas are pending termination"으로 기다린다.
  - `k8s.io/api/apps/v1/types.go` `DeploymentStatus.replicas`: "replicas is the total number of non-terminating pods targeted by this deployment". 종료 중 Pod는 `terminatingReplicas`로 따로 센다.
  - 종료 중인 옛 Pod는 drain(프로덕션 5초)과 처리 중 요청 대기(최대 20초) 동안 요청을 받고 처리한다(`apps/bff/src/platform/shutdown.ts`). `terminationGracePeriodSeconds: 40`(`deploy/k8s/base/bff.yaml`)이 지나면 SIGKILL로 끝난다.

## 작업 내용

계획된 회전의 절차를 deployment.md "JWT 서명 키 회전 (3단계)" 하나로 둔다. 운영 코드는 바꾸지 않는다(테스트·문서만).

| 단계 | `BFF_JWT_SECRET` | `BFF_JWT_SECRET_PREVIOUS` | 테스트 상수 |
| --- | --- | --- | --- |
| 시작 | 옛 키 K0 | 없음 | S0 |
| 1 | K0 | 새 키 K1 | S1 |
| 2 | K1 | K0 | S2 |
| 3 | K1 | 없음 | S3 |

- deployment.md
  - 제목 "(3단계)". 계획된 회전은 이 절차 하나이고, 유출 의심은 incident-response 1.1 긴급 회전으로 링크한다.
  - 왜 3단계인지: 서명은 현재 키, 검증은 현재·이전 키이고, 롤링 중 인접 두 단계의 Pod가 공존한다.
  - 키 만들기(예 `openssl rand -base64 48`, 프로덕션 32바이트 이상, 개발 기본값 금지, 이전 키 = 현재 키면 기동 실패)와 시크릿 공백 문단을 incident-response에서 옮겨 이 절 하나에만 둔다.
  - 각 단계 시작 조건: 앞 단계 `kubectl rollout status deployment/bff` 성공 후 `terminationGracePeriodSeconds`(bff.yaml, 지금 40초)가 지난 뒤. 숫자만 적지 않고 bff.yaml 값을 가리켜, grace 값을 바꾸면 이 대기도 바뀐다는 점을 적는다.
  - 3단계 대기: 2단계가 끝난 시점(rollout 성공 + grace)부터 `BFF_ACCESS_TTL_MS` 설정값 + 5초. "+5초"는 검증이 만료 뒤 5초까지 받아 주기 때문이라고만 적는다. Pod 시계가 실제로 5초 넘게 어긋나는 경우는 코드가 보장하지 않으므로 "시계 오차를 덮는다"고 쓰지 않는다.
  - External Secrets 반영(force-sync + rollout restart) 문단은 그대로다.
- incident-response.md 1.1: "계획된 회전" 절차를 지우고, 왜 3단계인지 한 문장과 deployment.md 절 링크만 둔다. 긴급 회전(`PREVIOUS` 없이 한 번에, 401 감수)은 다른 절차라 그대로 둔다. 1.1 첫 문단과 1.2 표도 그대로다.

대기 상한의 근거: 2단계가 끝난 시점 T 이후 옛 키로 서명하는 Pod는 없다(마지막 옛 Pod는 rollout 성공 전에 종료를 시작하고 grace 안에 끝난다). 시각 t ≤ T에 서명한 토큰은 `exp ≤ (t + TTL)/1000`이고, 검증은 `floor(now/1000) < exp + 5`일 때만 받으므로 `now ≥ t + TTL + 5초`이면 거부한다. 이 계산은 Pod 시계가 서로 맞다는 전제다. `exp`는 서명한 Pod의 시계로, `now`는 검증하는 Pod의 시계로 읽으므로 서명한 Pod의 시계가 d만큼 앞서 있었다면 그만큼 늦게까지 통과한다(리뷰 실측: 2초 앞선 S1 Pod의 토큰을 시계가 맞는 S2 Pod가 T0 + TTL + 5초에 받음). 발급 시각이 초에 맞지 않으면 내림으로 더 일찍 만료된다. 그래서 T + TTL + 5초는 늦지 않은 상한이다.

기각한 대안:
- incident-response의 한 번에 바꾸기를 남기고 deployment.md를 맞추기 — 코드상 옛 Pod가 새 키 토큰을 거부한다(대조군 테스트).
- 두 문서에 같은 절차를 복제 — 이번처럼 한쪽만 바뀌어 다시 어긋난다.
- 대기를 "rollout 성공 + TTL + 5초"로 — 종료 중인 옛 Pod가 rollout 성공 뒤에도 옛 키로 서명할 수 있다.

## 완료 기준

- [x] `apps/bff/src/platform/jwt-rotation-config.test.ts`에 describe "JWT 키 회전 3단계 (deployment.md, T203)". S0~S3을 프로덕션 필수값 위에서 실제 `loadConfig`로 읽고(설정 검사 통과까지 고정), `createAccessTokenService({ secret, previousSecret, ttlMs: config.accessTtlMs, now })`로 Pod를 만든다.
  1. 인접 쌍 (S0,S1)·(S1,S2)·(S2,S3): 양쪽이 서명한 토큰을 양쪽이 모두 검증한다.
  2. 대조군: 한 단계를 건너뛴 쌍에서 S0이 S2의 토큰을, S3가 S1의 토큰을 거부한다(이 행이 없으면 1이 무엇이든 통과할 수 있다).
  3. 대기: S1이 초에 맞는 T0에 서명한 토큰을 T0 + TTL + 5초 − 1ms에 S2는 받고 S3는 거부, T0 + TTL + 5초에 둘 다 거부. "+5초"는 상수 5_000으로 적는다(`DEFAULT_CLOCK_SKEW_SECONDS`에서 계산하면 그 상수의 변이를 못 잡는다).
  4. 초에 맞지 않는 서명 시각(+1·+500·+999ms): 서명 후 TTL + 5초에 S2가 거부한다(문서 대기가 상한).
  5. 끝 상태: S3는 S0·S1이 서명한 옛 키 토큰을 받지 않는다.
- [x] deployment.md 절, incident-response.md 1.1 "계획된 회전"만 바꾼다.
- [x] 검증: `scripts/ci/bff-test-no-skip.sh`, typecheck, biome check, lint:deps, 변이.

## 대화 기록

> **사용자**: 회차 5개만 더 진행해보자

## 작업 로그

- 2026-12-16: 아키텍처 설계(62회차 PR 2). 개발 의견 3개를 아키텍처가 수용했다. R6을 코드 변이에서 데이터 변이로 바꿨다(이전 키는 env에서만 오고 현재 키와 같으면 검증 목록에서 빠지므로, S3가 K0을 받게 하는 코드 변이가 없다). 초에 맞지 않는 시각 행을 더했고, "+5초"는 검증의 허용 범위로만 적는다. 아키텍처 요청으로 TTL은 "기본 15분"이 아니라 `BFF_ACCESS_TTL_MS` 설정값으로 적었다. 개발이 `rollout status`가 종료 중 Pod를 기다리지 않는 것을 찾아, 단계 시작 조건에 `terminationGracePeriodSeconds`를 더했다(아키텍처 수용).
- 2026-12-16: 구현. 로컬 PostgreSQL 16·redis-server로 `scripts/ci/bff-test-no-skip.sh` 974 pass / 0 skip / 0 fail. typecheck·biome check·lint:deps 통과.
- 2026-12-16: 변이 9개 모두 실패. 대상 테스트는 `jwt-rotation-config`·`config`·`config-secrets`·`config-email-hash`·`access-token` 테스트(DB 없이 도는 파일)다. 스크립트는 저장소 밖에 둔다.

  | 변이 | 실패 수(T203) | 실패하는 T203 테스트 |
  | --- | --- | --- |
  | R1 검증이 이전 키를 무시(`[secret]`만) | 4 (2) | 인접 S1·S2, 대기 |
  | R2 `loadConfig`가 이전 키를 null로 | 37 (2) | 인접 S1·S2, 대기 |
  | R3 검증 키가 이전 키만 | 3 (3) | 인접 세 쌍 모두 |
  | R4 시계 오차 0초 | 3 (1) | 대기(직전 행) |
  | R4b 시계 오차 4초 | 1 (1) | 대기(직전 행) |
  | R4c 시계 오차 6초 | 2 (2) | 대기(그 시각 행), 초에 맞지 않는 시각 |
  | R5 1단계 없이 한 번에(S1을 S2와 같게, 데이터) | 4 (4) | 인접 S0·S1, 대조군, 대기, 끝 상태 |
  | R6 3단계에서 이전 키를 남김(S3에 `PREVIOUS=K0`, 데이터) | 3 (3) | 대조군, 대기(직전 행), 끝 상태 |
  | R7 `exp`를 올림으로 계산 | 1 (1) | 초에 맞지 않는 시각 |

  R1은 인접 S0·S1을 실패시키지 않는다. 그 쌍에서는 K1로 서명하는 Pod가 없어 이전 키가 쓰이지 않기 때문이다(설계 문구 "(S0,S1)·(S1,S2)"는 실제로 (S1,S2)와 대기). R4b·R4c는 "+5초" 경계의 양쪽을, R7은 초에 맞지 않는 시각 행이 잡는다.
- 2026-12-16: 리뷰 반영. deployment.md 3단계 둘째 문장과 "대기 상한의 근거"에 Pod 시계가 서로 맞다는 전제와, 서명한 Pod의 시계가 앞서면 그 차이만큼 늦게까지 통과한다는 문장을 더했다. 운영 코드와 테스트는 바꾸지 않았다.
