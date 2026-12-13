# T158 — 프로젝트 생성 응답에 그 행의 sync seq를 싣는다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-13
- 완료: 2026-12-13

## 배경

웹은 태스크 쓰기를 응답의 version으로 "내가 보고한 변경"으로 알아본다(`apps/web/src/entities/task/server-cache.ts`의 `isUnreported`·`report`).
그래서 자기 태스크 변경이 SSE 델타로 돌아와도 집계(summaries·insights)를 다시 부르지 않는다(`docs/conventions/web-cache-policy.md`).
프로젝트 생성 응답(`apps/bff/src/modules/task/router.ts` `createProject`)은 `{ project }`뿐이라 웹이 자기 생성을 알아볼 값이 없다.
그래서 프로젝트를 만들면 웹 `commands.createProject`가 집계를 한 번 무효화하고, 곧 자기 생성이 델타로 돌아오면 pull이 또 무효화한다(집계 요청 2번).

이 태스크는 그 첫 단계로 bff 응답에 만든 행의 sync seq를 싣는다. 웹이 이 값을 쓰는 변경은 다음 태스크에서 한다.

## 작업 내용

- `ProjectStore.create`가 `{ project, syncSeq }`를 돌려준다. syncSeq는 그 행의 `sync_seq`다.
- 같은 클라이언트 ID 재시도는 지금 카운터가 아니라 처음 만든 행의 `sync_seq`를 준다(그 사이 다른 쓰기가 있어도).
  SQL은 재시도 조회에 `sync_seq`를 더하고, 메모리는 레코드의 `syncSeq`를 준다.
- router `createProject`는 포트 결과를 그대로 응답한다.
- 테스트: 어댑터 테스트(메모리·SQL)와 app 테스트에서 태스크 생성 → 프로젝트 생성 → 태스크 생성 → 같은 ID 재시도 흐름으로
  응답이 `syncSeq: 2`이고 재시도도 같으며 델타의 프로젝트 seq와 같음을 리터럴로 고정한다. 기존 호출부는 `{ project }`로 받게 바꾼다.

기각: `Project & { syncSeq }`처럼 평평하게 섞기. router가 그대로 `{ project }`에 넣으면 syncSeq가 웹 프로젝트 컬렉션 행에 섞인다.
포트 반환 모양을 응답 모양과 같게 두면 router가 손대지 않고 넘긴다.

바뀌지 않는 것: 웹 코드, 화면, 응답의 `project` 값, 재시도가 sync 커서를 올리지 않는 동작, 생성 뒤 알림.

## 완료 기준

- [x] 메모리·SQL 모두 재시도가 다른 쓰기 뒤에도 `syncSeq: 2`를 주고 델타의 seq와 같다
- [x] 재시도가 지금 카운터를 주는 변이(메모리, SQL), router가 커서를 주는 변이, router가 syncSeq를 빼는 변이가 각각 실패한다
- [x] typecheck(bff·web) / biome / lint:deps / bff 전체 테스트(PG·Redis 포함, skip 0)

## 대화 기록

> **사용자**: 좋아 계속하고싶어 이번엔 리퍅토링이 아니라 기존 기능의 성능 개선 또는 문제해결 그리고 사람 인지부하 고려된 코드 그리고 가독성과 확장성을 고려하도록 갸선하고싶다. 리팩토링이 아님 화면의 기능 변경은 없고 내부 동작이 달라져도됨 이때 작업 원칙과 코드 작성원칙은 리팩토링과 같음 내가 멈추라고 할때까지하자
>
> [중략]
>
> **사용자**: 앞으로 3개의 회차만 더하고 멈추자

## 작업 로그

- 2026-12-13: 아키텍처 설계(40회차). 초안 diff를 main 2bf5529에 적용해 확인했다.
- 2026-12-13: 구현. 초안 diff를 적용하고 app 테스트의 새 주석을 뺐다.
- 2026-12-13: 검증. typecheck(bff·web)·biome·lint:deps 통과, bff 639 pass / 0 fail / skip 0(PG16·Redis 7). 변이 4개가 각각 실패했다:
  메모리 재시도가 지금 카운터를 줌(2 fail), SQL 재시도가 지금 카운터를 줌(1 fail), router가 sync 커서를 줌(1 fail), router가 syncSeq를 뺌(1 fail).
