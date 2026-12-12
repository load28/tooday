# T145 — 오늘 화면의 구간 나누기를 한 번에

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-12
- 완료: 2026-12-12

## 배경

오늘 화면(`apps/web/src/features/today/today-screen.tsx`)은 고른 날의 태스크를 오전·오후·저녁 구간으로 나눠 그린다.
렌더마다 구간 셋을 돌며 `tasks.filter((task) => sectionOf(task.startAt) === sectionKey)`를 한다. 그래서 태스크 하나의
시작 시각을 렌더마다 세 번 읽는다. `sectionOf`는 `timeToMin`(`apps/web/src/shared/time.ts`, date-fns `parse`)으로 'HH:mm'을
해석한다.

오늘 화면은 상태 토글 한 번에도 여러 번 렌더된다(액션 진행 상태가 바뀔 때, 라이브 조회 결과가 바뀔 때).

측정(Node, vitest, 하루 태스크 30개의 시각 해석 비용만, 렌더 하나 분량을 1,000번 반복한 평균, 3회): 구간마다 거르기
(해석 90번) 0.26~0.45ms, 한 번에 나누기(해석 30번) 0.08~0.12ms. 절대값은 작지만 세 배 차이다.

같은 모양의 코드가 이미 있다. 프로젝트 보드(`apps/web/src/features/projects/project-detail-screen.tsx`)는 태스크를 상태별
`Record<TaskStatus, Task[]>`에 한 번에 나눠 담는다.

## 작업 내용

- 새 파일 `apps/web/src/features/today/day-sections.ts`: 구간 타입 `DaySection`, 순서 `SECTION_ORDER`, `sectionOf`(그대로
  옮김), 순수 함수 `groupBySection(tasks): Record<DaySection, Task[]>`. 태스크를 한 번 돌며 시각을 한 번만 읽어 구간
  배열에 넣는다. 구간 안 순서는 받은 순서 그대로다(조회가 이미 date, startAt 순으로 준다, T141).
- `today-screen.tsx`: 화면 안의 `DaySection`·`SECTION_ORDER`·`sectionOf`를 지우고, `groupBySection(tasks)` 결과에서 구간별
  배열을 꺼낸다. `timeToMin` import도 지운다.
- 테스트 `day-sections.test.ts`: 경계(11:59/12:00, 17:59/18:00), 구간 안 순서 유지, 태스크마다 `timeToMin`을 한 번만 부름
  (`vi.mock`으로 원래 함수를 감싼 spy).

변이(모두 실패 확인): `hour <= 12`, `hour <= 18`, 구간마다 거르는 옛 방식, `push` 대신 `unshift`.

기각한 대안:

- `useMemo`로 감싸기: 고른 날이 없을 때 일찍 반환하는 분기 뒤라 훅을 둘 수 없고, 앞으로 옮기면 화면 흐름이 바뀐다.
  한 번 나누기만으로 렌더당 비용이 태스크 수에 비례하는 한 번으로 줄어든다(남은 개수 세기와 같은 수준).
- `sectionOf`를 `Number(startAt.slice(0, 2))`로: 시각 해석을 `shared/time` 한 곳에 두는 규칙을 깨므로 하지 않는다.

바뀌지 않는 것: 화면(구간 제목, 구간 순서, 빈 구간 숨김, 구간 안 순서), 시각 경계.

## 완료 기준

- [x] `groupBySection` 단위 테스트(경계, 순서, 한 번만 읽기)가 통과하고 위 변이에서 실패한다
- [x] 오늘 화면이 구간마다 거르지 않고 `groupBySection` 결과를 쓴다
- [x] web typecheck, `biome check`, `lint:deps`, web 전체 테스트 통과

## 대화 기록

> **사용자**: 좋아 계속하고싶어 이번엔 리퍅토링이 아니라 기존 기능의 성능 개선 또는 문제해결 그리고 사람 인지부하 고려된 코드 그리고 가독성과 확장성을 고려하도록 갸선하고싶다. 리팩토링이 아님 화면의 기능 변경은 없고 내부 동작이 달라져도됨 이때 작업 원칙과 코드 작성원칙은 리팩토링과 같음 내가 멈추라고 할때까지하자
>
> **사용자**: 엔터프라이즈로 가려면 이 내용은 작업목록에 넣어놓자 개선으로 대신 무조건이 아니라 충분히 각각 기존방식대로 검토후 진행하자 아예 안해도 됨 필요하면 적합하게 적용함

## 작업 로그

- 2026-12-12: 아키텍처 설계(33회차). 초안 diff를 origin/main 33b2ac8에 `git apply --check`로 확인했다.
- 2026-12-12: `day-sections.ts`에 `groupBySection`을 두고 오늘 화면이 그 결과를 쓰게 했다. 변이 넷(`hour <= 12`,
  `hour <= 18`, 구간마다 거르기, `unshift`)에서 테스트가 실패했다. 검증: web tsc, `biome check`, `lint:deps`, web 전체
  테스트 25 files 187 pass.
