# T152 — Redis Lua 스크립트를 EVALSHA로 실행

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-13
- 완료: 2026-12-13

## 배경

bff의 Redis Lua 스크립트 5개가 호출마다 `EVAL`로 본문을 통째로 보낸다.

- `apps/bff/src/platform/rate-limit/redis.ts` `HIT_SCRIPT`(258자) — tRPC 요청마다 돈다.
- `apps/bff/src/platform/sse-slots.ts` `ACQUIRE_SCRIPT`(247자)·`RENEW_SCRIPT`(127자)
- `apps/bff/src/modules/auth/session-cutoff-cache.ts` `WRITE_SCRIPT`(381자)
- `apps/bff/src/modules/auth/adapters/redis.ts` `ROTATE_SCRIPT`(1625자)

Redis 문서 "Scripting with Lua"(redis.io/docs/latest/develop/programmability/eval-intro/) Script cache 절:
"Repeatedly calling EVAL to execute the same set of parameterized scripts, wastes both network bandwidth and also has
some overheads in Redis." "Applications that use scripts should always call EVALSHA to execute them."

로컬 측정(redis 7, Bun 1.4.4, 20k회 ×3, 아키텍처 노트 T152-measure.ts.txt): 순차 EVAL 37.5~41.0µs, EVALSHA 35.0~36.4µs.
동시 EVAL 5.42~5.69µs, EVALSHA 3.85~4.05µs. 네트워크 너머에서는 본문 바이트만큼 더 줄어든다.

## 작업 내용

새 `apps/bff/src/platform/redis/script.ts`에 `redisScript(source)`를 둔다.

- SHA1 다이제스트를 한 번 계산한다(`Bun.CryptoHasher('sha1')`, 기존 sha256 사용처와 같은 API).
- `run(send, keys, args)`은 `EVALSHA sha numkeys ...keys ...args`를 보낸다.
- 오류 메시지가 `NOSCRIPT`로 시작하면 같은 키·인자로 `EVAL source ...`를 한 번 보낸다. 다른 오류는 그대로 던진다.

호출처 4파일은 스크립트 상수를 `redisScript(...)`로 감싸고 `run`에 자기 `send`를 넘긴다. sse-slots·session-cutoff는
기존 private `send`(타임아웃)를 그대로 지나므로 왕복마다 상한을 받는다. rate-limit은 지금처럼 `run` 전체를 `withTimeout`으로 감싼다.

근거(같은 문서):
- Script cache: "Every script you execute with EVAL is stored in a dedicated cache" — EVAL 한 번이면 캐시에 오른다.
- Cache volatility: 캐시는 재시작·페일오버·`SCRIPT FLUSH`로 비워질 수 있고, 그때 EVALSHA는 `NOSCRIPT`를 돌려준다.
- EVALSHA in the context of pipelining: "a client library's implementation should revert to using plain EVAL of
  parameterized in the context of a pipeline." Bun RedisClient는 명령을 자동 파이프라이닝한다(bun.com/docs/runtime/redis).
  그래서 NOSCRIPT 때 `SCRIPT LOAD`+`EVALSHA`(왕복 2) 대신 `EVAL`(왕복 1, 실행과 캐시 적재)로 되돌린다.

기각한 대안: 부팅 때 `SCRIPT LOAD`로 미리 올리기. 캐시는 페일오버·재시작에 비워지므로 NOSCRIPT 처리는 어차피 필요하고,
부팅 순서에 Redis 의존이 하나 더 생긴다.

바뀌지 않는 것: 스크립트 본문, 반환값 해석, 타임아웃 값, 장애 처리, 스크립트 아닌 명령(GET·SET NX·ZREM), API, 화면.

## 완료 기준

- [x] 다섯 스크립트가 EVALSHA로 나가고, NOSCRIPT일 때만 EVAL로 한 번 되돌린다
- [x] 스크립트 캐시를 비운 통합 테스트에서 명령 순서가 `EVALSHA, EVAL, EVALSHA`다
- [x] 절반만 고친 변이(헬퍼 쪽 4개, 호출처 6개)가 각각 테스트로 실패한다
- [x] bff typecheck, `biome check`, lint:deps, bff 전체 테스트 통과(PG_TEST_URL, REDIS_TEST_URL, skip 0)

## 대화 기록

> **사용자**: 좋아 계속하고싶어 이번엔 리퍅토링이 아니라 기존 기능의 성능 개선 또는 문제해결 그리고 사람 인지부하 고려된 코드 그리고 가독성과 확장성을 고려하도록 갸선하고싶다. 리팩토링이 아님 화면의 기능 변경은 없고 내부 동작이 달라져도됨 이때 작업 원칙과 코드 작성원칙은 리팩토링과 같음 내가 멈추라고 할때까지하자
>
> [중략]
>
> **사용자**: 주간한고 70프로까지 회차를 진행하자

## 작업 로그

- 2026-12-13: 아키텍처 설계(37회차). 초안 diff를 main 8895734에 `git apply --check`로 확인했다.
- 2026-12-13: 구현. 초안 diff를 적용하고, sse-slots·session-cutoff 명령 테스트에 스크립트 아닌 명령(ZREM, GET, SET NX)이
  그대로 나가는지 더했다. 변이는 각각 실패했다: 항상 EVAL(8), 모든 오류에 EVAL(1), 되돌림 없음(23), sha256(2),
  rate-limit·session-cutoff·refresh 회전·sse 둘 다·sse 잡기만·sse 연장만을 옛 EVAL로(각 1). bff typecheck, `biome check`,
  lint:deps, bff 전체 테스트 633 pass / 0 fail / 0 skip(PG16·redis 7 로컬, 이 작업 전용 테스트 DB).
- 2026-12-13: 리뷰 반영. NOSCRIPT 뒤 EVAL마저 실패하면 그 오류를 그대로 던지고 명령이 EVALSHA, EVAL 두 번뿐인지 보는 단위 테스트를
  더했다. 되돌림 EVAL 오류를 삼키는 변이가 이 테스트로 실패한다. 코드는 바꾸지 않았다.
