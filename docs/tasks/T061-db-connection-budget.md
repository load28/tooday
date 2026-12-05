# T061 — DB 연결 예산과 풀 설정

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-05
- 완료: 2026-12-05

## 배경

여러 BFF·웹 Pod를 AWS EKS에 Argo CD로 롤링 배포하는 것을 전제로 한다(ALB, RDS PostgreSQL, ElastiCache Redis, HPA).

- `apps/bff/src/platform/db/postgres.ts` — 풀 크기 기본 10, 유휴 연결 정리·연결 최대 수명 설정이 없다.
  Pod 수 × 10 + 마이그레이션 연결이 RDS `max_connections`를 넘을 수 있다. RDS 장애 조치(failover) 뒤 죽은 연결을 오래 들고 있을 수 있다.

## 작업 내용

- 풀에 `idleTimeoutMillis`(기본 30초)와 연결 최대 사용 횟수/수명(`maxLifetimeSeconds`, 기본 30분)을 설정 가능하게 둔다.
- 운영 문서에 연결 예산 공식(HPA 최대 Pod × 풀 크기 + 여유 ≤ max_connections × 0.8)과 RDS Proxy 사용 조건을 적는다.
  사용자별 잠금이 트랜잭션 단위(`pg_advisory_xact_lock`)라 RDS Proxy와 함께 써도 고정(pinning)되지 않는다.

## 완료 기준

- [x] 풀 유휴·수명 설정이 환경 변수로 조절된다
- [x] 운영 문서에 연결 예산이 있다
- [x] 테스트 통과

## 대화 기록

> **사용자**: 지금 서버가 여러곳에 아르고 cd를 이용해서 aws에 pod?형태로 배포한다는것을 가정하고 개선해야하는 부분들을 찾아봐
>
> **Claude**: 여러 Pod로 띄울 때 필요한 핵심 로직은 이미 상당 부분 들어 있습니다. 부족한 것은 **배포와 운영에 필요한 부분**입니다. [중략]
>
> **사용자**: 지금까지 나온내용도 각자 태스크로 만들어주고 코드적으로도 더 검토해서 분산환경에 문제가 될 수 있는 부분들을 모두 개선하거나 문제를 수정하자

## 작업 로그

- 2026-12-05: 태스크 생성.
- 2026-12-05: 풀에 `idleTimeoutMillis`·`maxLifetimeSeconds`(환경 변수로 조절), `docs/operations/database.md`(연결 예산·RDS Proxy).
  검증: bff typecheck, platform 테스트 통과(풀 설정 기대값 갱신).
