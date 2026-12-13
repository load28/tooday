# T160 — 웹이 프로젝트 생성 응답의 seq로 자기 생성을 알아본다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-13
- 완료: 2026-12-13

## 배경

T158로 bff `createProject` 응답이 `{ project, syncSeq }`를 준다. syncSeq는 만든 행의 sync seq이고 재시도도 같은 값이다. 웹은 아직 이 값을 쓰지 않아 두 문제가 남았다.

1. 이중 무효화: `apps/web/src/entities/task/commands.ts` `createProject`가 집계를 무효화하고, 자기 생성이 델타로 돌아오면
   `apps/web/src/entities/task/server-cache.ts` pull이 `delta.projects.length > 0`으로 또 무효화한다(집계 요청 2번).
   태스크는 `reportedVersions`로 이것을 막지만 프로젝트에는 같은 기록이 없다.
2. 되돌림: 생성 응답을 `applyProjects([project], cursor ?? 0)`로 반영해 그 행의 seq가 아니라 지금 커서로 비교한다.
   응답이 늦어 그 사이 pull이 같은 프로젝트의 더 새 변경을 반영했으면, 응답이 지금 커서로 비교를 통과해 행을 옛 값으로 되돌린다.

## 작업 내용

- `TaskTransport.createProject`의 반환 타입을 `{ project: Project; syncSeq: number }`로 둔다. router의 추론 타입이 이미 이 모양이라 router는 그대로다.
- commands의 의존에서 `invalidateAggregates`·`applyProject`를 빼고 `confirmProject(project, syncSeq)`를 둔다.
  태스크의 `confirmTask`처럼 반영·보고·무효화를 confirm이 한다.
- server-cache는 `reportedProjectSeqs`에 보고한 seq를 기록하고, pull은 델타의 프로젝트 중 보고한 seq보다 새 것이 있을 때만 집계를 무효화한다.
  `confirmProject`는 응답을 그 행의 seq로 반영한다.
- `docs/conventions/web-cache-policy.md`에 Project의 seq 비교 규칙을 한 항목 더하고, 원격 변경 무효화 조건을 "프로젝트 seq"로 맞춘다.

기각: 태스크의 `reportedVersions`와 프로젝트의 기록을 하나의 헬퍼로 합치기. 키 종류(version, seq)가 달라 목적 밖이다.

바뀌지 않는 것: 화면, bff, 태스크 경로, 스냅샷·SSR seed의 프로젝트 seq(커서), 다른 기기 프로젝트 변경의 무효화.

## 완료 기준

- [x] 늦게 온 생성 응답이 먼저 반영된 더 새 원격 변경을 되돌리지 않는다
- [x] 자기 생성 델타는 집계를 다시 부르지 않고, 같은 프로젝트의 다른 기기 변경은 다시 부른다(호출 횟수 리터럴)
- [x] 절반만 고친 변이 6개가 각각 실패한다
- [x] typecheck(bff·web) / biome / lint:deps / web 테스트

## 대화 기록

> **사용자**: 좋아 계속하고싶어 이번엔 리퍅토링이 아니라 기존 기능의 성능 개선 또는 문제해결 그리고 사람 인지부하 고려된 코드 그리고 가독성과 확장성을 고려하도록 갸선하고싶다. 리팩토링이 아님 화면의 기능 변경은 없고 내부 동작이 달라져도됨 이때 작업 원칙과 코드 작성원칙은 리팩토링과 같음 내가 멈추라고 할때까지하자
>
> [중략]
>
> **사용자**: 앞으로 3개의 회차만 더하고 멈추자

## 작업 로그

- 2026-12-13: 아키텍처 설계(41회차). 초안 diff를 main 927bf3d에 적용해 확인했다.
- 2026-12-13: 구현. 초안 diff를 그대로 적용했다.
- 2026-12-13: 검증. typecheck(bff·web)·biome·lint:deps 통과, web 189 pass. 변이 6개가 각각 server-cache 테스트 1개를 실패시켰다:
  pull이 `delta.projects.length > 0`로 판단, confirmProject가 지금 커서로 반영, 보고 seq 기록 빠짐, 미보고 판단을 id 존재로,
  confirmProject가 무효화 안 함, `>=` 비교.
