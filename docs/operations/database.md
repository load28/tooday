# DB 연결 예산 (T061)

BFF Pod마다 PostgreSQL 연결 풀을 하나씩 가진다. Pod가 늘면 연결 수도 함께 는다.
배포 전에 아래 식이 RDS 한도 안에 드는지 확인한다.

```
HPA 최대 Pod 수 × BFF_PG_POOL_SIZE  +  마이그레이션 Job 1  +  운영 여유(관리 도구·모니터링 10)
  ≤  RDS max_connections × 0.8
```

예: Pod 최대 10, 풀 10 → 100 + 1 + 10 = 111. `db.t4g.medium`(max_connections 약 400) 안에 든다.

## 풀 설정

| 환경 변수 | 기본값 | 뜻 |
| --- | --- | --- |
| `BFF_PG_POOL_SIZE` | 10 | Pod 하나의 최대 연결 수 |
| `BFF_PG_IDLE_TIMEOUT_MS` | 30000 | 쓰지 않는 연결을 닫는 시간 |
| `BFF_PG_MAX_LIFETIME_SECONDS` | 1800 | 연결 최대 수명. 장애 조치 뒤 새 노드로 연결이 다시 퍼진다 |
| `BFF_PG_STATEMENT_TIMEOUT_MS` | 10000 | 문장 하나의 최대 실행 시간 |
| `BFF_PG_CONNECT_TIMEOUT_MS` | 5000 | 풀에서 연결을 얻기까지 기다리는 상한 |

## RDS Proxy

Pod 수가 많아져 식을 넘기면 RDS Proxy를 앞에 둔다.

- 사용자별 쓰기 잠금은 트랜잭션 단위(`pg_advisory_xact_lock`)라 연결 고정(pinning)을 일으키지 않는다.
- 주기 작업 잠금(T059)은 세션 잠금이라 작업 동안 연결 하나가 고정된다. 6시간·1시간에 한 번이라 영향이 작다.
- 세션 파라미터(`statement_timeout` 등)를 연결 시작 옵션으로 보내므로, Proxy에서는 연결 고정이 생긴다.
  Proxy를 쓸 때는 RDS 파라미터 그룹에 같은 값을 두고 BFF 쪽 옵션을 끄는 것을 검토한다.
