# T074 — server-cache.ts에서 sync-sink 순수 모듈 분리 (동작 불변)

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-06
- 완료: 2026-12-06

## 배경

`apps/web/src/entities/task/server-cache.ts`(537줄)에서 TanStack DB sync 파라미터(`taskSink`/`projectSink`)에
begin→write→commit 하는 코드가 7곳에 흩어져 있고, 매번 행 추적 상태(`versions`, `taskKeys`, `projectKeys`,
`projectSeqs`)를 함께 갱신한다: `applyTasks`, `applyProjects`, `removeTask`, `pull`의 프로젝트 삭제 분기,
`resync`의 stale 태스크·프로젝트 삭제, `prune`. 버전/seq 게이트 규칙이 서버 캐시의 네트워크·범위 로직과
섞여 단독으로 테스트할 수 없다.

## 작업 내용

1. 새 순수 모듈 `apps/web/src/entities/task/sync-sink.ts` — sink 참조와 키·표식(태스크=version, 프로젝트=syncSeq)
   추적을 묶은 작은 팩토리 `createTaskSink`/`createProjectSink`. 공통 부분(attach/detach, seed, delete, evict)은
   모듈 내부 헬퍼 하나로 공유한다. React·네트워크·server-cache 내부 상태에 의존하지 않는다.
2. `sync-sink.test.ts`를 먼저 작성해 가짜 sink(begin/write/commit 기록)로 규칙을 고정한다.
3. `server-cache.ts`가 새 모듈을 쓰도록 교체한다. begin/write/commit 순서·횟수(빈 트랜잭션 포함), prune의
   commit 비대기, 커서 전진 시점, sink 교체·해제 시점(owner 비교 포함), 공개 export는 그대로 둔다.

기각: sink 래퍼를 컬렉션 옵션 생성까지 감싸는 일반화 — 범위가 커지고 server-cache의 수명 로직이 흩어진다.

## 완료 기준

- [x] sync-sink.test.ts가 규칙(버전 게이트, insert/update 구분, tombstone 기억, 없는 키 삭제 무시,
      프로젝트 seq >= 수용, 범위 해제 시 표식 삭제, sink 없음·빈 rows 무시)을 고정
- [x] 기존 server-cache.test.ts, server-cache-render.test.tsx 무수정 통과
- [x] 루트 `bun run test`, `bun run typecheck`, `bun run check`, `bun run lint:deps` 통과

## 대화 기록

> **사용자**: 지수 1라운드 계획 E: web/entities/task/server-cache.ts에서 sync-sink.ts 순수 모듈 분리+테스트

## 작업 로그

- 2026-12-06: `sync-sink.ts`(createTaskSink/createProjectSink)와 `sync-sink.test.ts`(16 케이스)를 추가해 가짜 sink로
  게이트·삭제·범위 해제·seed 규칙을 고정했다.
- 2026-12-06: `server-cache.ts`의 7곳과 seed·cleanup을 새 모듈로 교체했다. `evict`는 트랜잭션을 열지 않으면
  undefined를 돌려줘 resync가 그때 await하지 않고, prune은 커밋을 기다리지 않는 기존 동작을 유지한다.
  기존 server-cache.test.ts·server-cache-render.test.tsx는 무수정 통과. 루트 `bun run test`(web 157 pass, 4/4 tasks),
  `bun run typecheck`, `bun run check`, `bun run lint:deps` 모두 통과.
