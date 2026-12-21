# T225 — EKS 클러스터 쿠버네티스 버전의 지원 기간을 고정한 AWS 문서 원문으로 CI가 지킨다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-21
- 완료: 2026-12-21

## 배경

`deploy/terraform/variables.tf` 19행 `kubernetes_version` 기본값은 `"1.33"`이고, `scripts/ci/pinned-kubernetes-openapi.ts`의 `kubernetesVersion`이
같은 값임을 T223 바인딩 검사가 지킨다. 그런데 이 버전이 Amazon EKS에서 언제까지 지원되는지는 저장소 어디에서도 보지 않았다.
1.33은 2026-07-29에 표준 지원이 끝나 오늘(2026-12-21) 연장 지원(추가 요금) 기간인데, 아무 검사도 이를 알리지 않았다.
73회차 아키텍처 설계가 이 태스크로 정했다.

근거 원문(2026-12-21에 직접 받아 확인):

| 위치 | 내용 |
| --- | --- |
| EKS 사용자 가이드 "Understand the Kubernetes version lifecycle on EKS" 원본 `awsdocs/amazon-eks-user-guide` `latest/ug/versioning/kubernetes-versions.adoc` | 커밋 `24be9285eda48b5757e4c4a31a027bde218365e4`(2026-11-09, 이 파일을 마지막으로 바꾼 커밋), 17,913바이트, sha256 `4a1afd7ac267375404840608c2630fddf9b6320859f44d94c1d6c54490a4363e`. mainline 머리 `cecf8f28…`의 같은 파일과 sha256이 같다 |
| 같은 파일 69·73행 | "Billing for extended support starts at the beginning of the day that the version reaches end of standard support, in the UTC+0 timezone. The dates in the following table use the UTC+0 timezone." / "Dates with only a month and a year are approximate and are updated with an exact date when it's known." |
| 같은 파일 83~133행 | `[%header,cols="5"]` 속성 줄 뒤 `\|===`로 여닫는 표. 머리 칸 `Kubernetes version` / `Upstream release` / `Amazon EKS release` / `End of standard support` / `End of extended support`. 칸마다 `\|`로 시작하는 한 줄, 행 사이 빈 줄 |
| 같은 표 115~119행 | `` `1.33` `` / April 23, 2025 / May 29, 2025 / July 29, 2026 / July 29, 2027 |
| 같은 파일 21행 | "A minor version is under standard support in Amazon EKS for the first 14 months after it's released. Once a version is past the end of standard support date, it enters extended support for the next 12 months. Extended support allows you to stay at a specific Kubernetes version for longer at an additional cost per cluster hour." |
| 같은 파일 186행 | "We will announce the end of standard support date of a given Kubernetes minor version at least 60 days in advance." |
| 같은 파일 193행 | Health 알림은 "at least 60 days from the date of the notice" |
| 같은 파일 242·246행 | "On the end of extended support date, you can no longer create new Amazon EKS clusters with the unsupported version. Existing control planes are automatically updated …" / "You won't receive any notification before the update." |
| 게시본 https://docs.aws.amazon.com/eks/latest/userguide/kubernetes-versions.html (2026-12-20 22:54 UTC 사본) | 표의 1.37~1.32 행 날짜가 위 커밋의 표와 모두 같다. 아키텍처 노트에 저장소 사본이 게시본보다 늦은 적이 있다고 적혀 있어 대조했다 |

## 작업 내용

목적 하나: 클러스터 쿠버네티스 버전의 지원 기간을, 고정한 AWS 문서 원문으로 CI가 지킨다.

1. `scripts/ci/pinned-eks-kubernetes-versions.ts`(새): 출처 데이터만 둔다. `{ commit(40자 SHA), path, sha256 }`. 저장소에 태그가 없어 커밋으로 고정한다.
   날짜를 손으로 옮겨 적지 않는다(72회차 교훈: 손 표의 옮겨 적기 오타는 독립 출처 없이 잡히지 않는다).
2. `scripts/ci/pinned-download.ts`(새): URL을 받아 sha256이 정확히 같을 때만 내용을 돌려주는 `downloadPinned`와 `digestError`.
   `digestError`는 `kubernetes-openapi.ts`에서 옮겼다 — 쿠버네티스 OpenAPI 전용 모듈에 일반 함수를 두면 EKS 쪽이 그 모듈에 기대게 된다.
   `fetch-kubernetes-openapi.ts`는 이 함수를 쓰도록 바꿨고 인자·출력·test.yml 단계는 그대로다. 옮긴 `digestError` 테스트는
   `pinned-download.test.ts`로 갔고 Security 워크플로의 새 job에서 돈다(그 job도 모든 PR에서 돈다).
3. `scripts/ci/eks-version-support.ts`(새, 순수 함수):
   - `readSupportEnds(adoc, version)`: `|===`로 여닫는 표 가운데 머리 칸 5개가 위 이름과 정확히 같은 표가 정확히 하나여야 한다.
     그 표의 속성 줄은 정확히 `[%header,cols="5"]`이어야 한다. AsciiDoc은 행을 빈 줄이 아니라 표의 열 수와 칸 구분자(`|`) 순서로 나누고,
     `%header`가 첫 행을 머리로 만든다(아래 "AsciiDoc 표 근거"). `cols="5"`의 한 숫자는 언어 문서상 열 하나의 너비 지정자이고,
     Asciidoctor가 옛 문법으로 처리해 다섯 등폭 열로 만든다. 게시본 표가 다섯 열로 그려지고 1.37~1.32 날짜가 이 커밋과 같다는 대조도 이와 맞는다.
     그래서 이 줄이 원문과 같을 때만 다섯 칸씩 끊어 읽는 것이 실제로 그려지는 표와 같다.
     칸마다 `|`로 시작하고 다른 `|`가 없는 한 줄이어야 하고(한 줄 여러 칸, 칸 지정자, 이어지는 줄 거부), 칸 수가 5의 배수여야 한다.
     버전 칸이 정확히 `` `1.33` ``인 행이 정확히 하나여야 한다. 표준·연장 지원 종료일은 영어 월 이름 "Month D, YYYY" 꼴의 실제 날짜만 받고,
     월·연도만 있는 근사값은 원문이 근사값이라 한 값이라 판정하지 않고 실패한다.
   - `parseIsoDate`(YYYY-MM-DD 실제 날짜만), `isSupportLevel`(정확히 `extended`·`standard`), `supportResult`(UTC 일 단위 비교).
   - extended: 오늘 ≥ 연장 지원 종료일이면 실패. standard: 오늘 ≥ 표준 지원 종료일 − 60일이면 실패.
4. `scripts/ci/fetch-eks-kubernetes-versions.ts <출력>`, `scripts/ci/check-eks-version-support.ts <adoc> <오늘> <기준>`(새).
   검사하는 버전은 `pinned-kubernetes-openapi.ts`의 `kubernetesVersion`을 import한다(terraform을 다시 읽지 않는다).
   통과·실패 출력에 버전, 두 종료일, 기준과 마감일, 오늘, 고정 원문(커밋·경로)을 적는다.
5. `.github/workflows/security.yml`에 `EKS version support` job: 단위 테스트 → 원문 받기 → 검사. 기준은 Dependency audit와 같이
   이벤트로 환경 변수 값을 고른다(PR·main 푸시 = extended, schedule·workflow_dispatch = standard). Security 워크플로를 고른 이유:
   코드 변경 없이 시간이 지나서 생기는 위험을 주간 실행으로 잡는 유일한 워크플로이고, PR = 머지 기준·주간 = 감시 기준 구조가 이미 있다.
   test.yml은 같은 회차 T224가 바꾸므로 건드리지 않는다.
6. `docs/operations/deployment.md` 새 절 "클러스터 쿠버네티스 버전 지원 기간 (T225)".

### AsciiDoc 표 근거

2026-12-21에 raw.githubusercontent.com에서 직접 받아 행 번호로 확인했다(리뷰 R1).

| 위치 | 내용 |
| --- | --- |
| asciidoctor/asciidoc-docs `45b7693d7327c8850e7f486049c125fb61e666db` `docs/modules/tables/pages/add-cells-and-rows.adoc` 21행 | "Once the processor reaches the last column assigned to the table, the next cell it encounters is placed in a new row." |
| 같은 파일 109행 | "the row a cell in placed on is determined by the number of columns in a table and the order in which the processor encounters the cell's separator (`\|`)" |
| 같은 저장소 `build-a-basic-table.adoc` 67행 | "The suggestion to start each cell on its own line and to separate rows by empty lines is merely a stylisic choice." |
| 같은 저장소 `add-header-row.adoc` 11~12행 | 첫 행의 머리 지정은 `options` 속성에 `header`를 준다(축약 `%value`) |
| 같은 저장소 `add-columns.adoc` 23행 | "When the specifier is a number, such as `1` or `50`, the integer represents the width of the column …" — 한 숫자는 열 하나의 너비다 |
| 같은 파일 80행 | 열 수를 숫자로 주는 문법은 곱셈자 `<n>*`: "The integer represents the number of consecutive columns to be added to the table." |
| asciidoctor/asciidoctor `ee69e182cb2daeda70b690e64c52a174213e2c74` `lib/asciidoctor/parser.rb` 2465~2467행 (v2.0.23은 2438~2440행) | `parse_colspecs`: `# check for deprecated syntax: single number, equal column spread` → `::Array.new(records.to_i) { { 'width' => 1 } }`. 그래서 `cols="5"`는 다섯 등폭 열이 된다 |

### 기준 두 단계를 고른 근거

- extended(머지 기준): 연장 지원 종료일부터 그 버전으로 새 클러스터를 만들 수 없고 제어 평면이 알림 없이 자동으로 올라간다(242·246행).
- standard(감시 기준): AWS가 표준 지원 종료일을 최소 60일 전에 알린다(186·193행). 종료일 UTC 0시부터 연장 요금이 붙는다(69행).
- 지금 1.33은 extended 통과(2027-07-29 전), standard 실패(마감 2026-05-30). 다음 월요일 주간 실행이 실패하는 것이 의도한 결과이고,
  다음 회차의 버전 올림으로 해소된다.

### 한계

- `kubernetes_version` 기본값만 본다(tfvars로 덮은 값은 보지 않는다).
- 노드 그룹 버전, 애드온·차트의 쿠버네티스 호환, 클러스터 업그레이드 정책(`EXTENDED` 기본값) 설정은 보지 않는다.
- 고정한 원문은 AWS가 날짜를 바꿔도 따라가지 않는다. 새 커밋을 고를 때 게시본과 표를 대조한다.

## 완료 기준

- [x] 로컬: 새 테스트와 `kubernetes-openapi.test.ts` 통과
- [x] 로컬 변이가 모두 테스트를 실패시킨다(작업 로그)
- [x] CI 실측: 실제 원문으로 extended 통과, standard 실패, sha256 불일치 실패
- [x] CI: 임시 커밋을 되돌린 뒤 PR에 걸리는 모든 job 초록

## 대화 기록

> **사용자**: 다음 두회차 진행

## 작업 로그

- 2026-12-21: 원문을 raw.githubusercontent.com에서 커밋 `24be928…`과 mainline 머리 두 곳으로 받아 sha256이 같음을 확인했다.
  이 파일을 마지막으로 바꾼 커밋은 저장소를 트리 없이 받아 `git log -- latest/ug/versioning/kubernetes-versions.adoc`으로 찾았다.
  게시본 표와 1.37~1.32 행을 대조했다. 받은 원문으로 CLI를 돌려 extended 통과, standard 실패를 확인했다.
- 2026-12-21: 로컬 `bun test ./scripts/ci/eks-version-support.test.ts ./scripts/ci/pinned-download.test.ts ./scripts/ci/kubernetes-openapi.test.ts` 통과.
  변이 30개를 하나씩 넣어 새 테스트 두 파일을 돌렸다. 29개가 실패했고, "월 대소문자 무시"는 정규식을 통과해도 월 이름을 찾지 못해
  같은 날짜 오류로 거부되므로 동작이 같다(살아남은 변이가 아니라 같은 동작).

  | 변이 | 실패 테스트 수 |
  | --- | --- |
  | extended 당일 통과(< 대신 <=) | 2 |
  | 60일 대신 59일 | 6 |
  | 60일 대신 61일 | 6 |
  | standard가 연장 종료일 사용 | 6 |
  | standard가 60일 빼지 않음 | 6 |
  | 속성 줄 검사 빠짐 | 4 |
  | 한 줄 여러 칸 허용 | 1 |
  | 칸 수 배수 검사 빠짐 | 1 |
  | 버전 칸 포함 비교 | 1 |
  | 버전 칸 역따옴표 없이도 | 1 |
  | 근사값 구분 빠짐 | 2 |
  | 없는 날짜 허용 | 5 |
  | 표준·연장 칸 뒤바뀜 | 5 |
  | 표준 칸 대신 EKS 릴리스 칸 | 16 |
  | 달력 표 여럿이면 첫 표 | 1 |
  | 행 여럿이면 첫 행 | 1 |
  | 월 대소문자 무시 | 0 |
  | 일 앞 0 허용 | 1 |
  | 머리 칸 대소문자 무시 | 1 |
  | 머리 칸 앞 4개만 | 1 |
  | 여닫는 줄 홀수 허용 | 1 |
  | 커밋 대문자 허용 | 1 |
  | 커밋 접두만 | 2 |
  | 오늘 날짜 없는 날 허용 | 2 |
  | 수준 앞뒤 공백 허용 | 2 |
  | 수준 대소문자 무시 | 1 |
  | HTTP 상태 무시 | 1 |
  | digest 대소문자 무시 | 1 |
  | digest trim | 2 |
  | digest 불일치여도 내용 반환 | 1 |
- 2026-12-21: CI 실측(PR #240).
  - (a) 첫 커밋 bb6fddc: 받기 단계가 `sha256 4a1afd7a…363e이 일치하는 17913바이트`를 저장했고, PR 기준 검사가
    `쿠버네티스 1.33: 표준 지원 종료 2026-07-29, 연장 지원 종료 2027-07-29. 기준 extended의 마감은 연장 지원 종료일인 2027-07-29이고 오늘은 2026-12-21다 — 마감 전이다`로 통과했다.
    같은 실행에서 `check-pr-workflow-keys.test.ts`의 저장소 워크플로 job 수(5개 → 6개)와 Biome 포맷을 지적받아 480853a·ac560a3으로 맞췄고, ac560a3에서 모든 job 초록.
  - (b) 임시 커밋 952ab91: PR에서도 기준을 standard로 → 받기는 성공하고 검사 단계만
    `기준 standard의 마감은 표준 지원 종료일 60일 전인 2026-05-30이고 오늘은 2026-12-21다 — 마감이 됐거나 지났다`로 실패(job 156706662896).
  - (c) 임시 커밋 4b72e0d: 기준을 되돌리고 고정 sha256 마지막 글자를 바꿈 → 받기 단계만 `sha256이 정확히 …363f이어야 한다(지금: …363e)`로 실패(job 156707004116).
  - 같은 회차 T224가 먼저 머지돼 main을 머지 커밋 d3208c6으로 받았다(`docs/tasks/index.md` 행 번호순). 이 커밋이 임시 변경을 되돌린다.
- 2026-12-21: 리뷰 반영(PR #240 리뷰 코멘트).
  - R1: 위 "AsciiDoc 표 근거" 표를 넣고, `cols="5"`가 언어 문서상 너비 지정자이며 Asciidoctor 옛 문법 처리로 다섯 열이 된다고 고쳐 적었다. 코드 변경 없음.
  - R2: `scripts/ci/check-eks-version-support.test.ts`(새). 입력(인자 부족, 오늘 날짜 오류, 기준 오류, 버전 행 없음), 판정(같은 문서·같은 오늘에서
    extended 종료 코드 0, standard 1, 오늘 인자로 경계가 움직임), CI 연결(security.yml `eks-version-support` job의 테스트 → 받기 → 검사 순서,
    `on` 이벤트 네 개, 검사 단계 `SUPPORT_LEVEL` 식). security.yml 테스트 단계에 이 파일을 더했다.
  - S1: `rowsOf`를 `Array.from({ length: 행 수 })`로. 동작 같음. S2: deployment.md 실패 조건을 코드 순서와 범위대로 고쳤다(`|===` 짝 포함).
  - 로컬 새 테스트 세 파일 통과. 변이 38개 중 37개가 실패했고(나머지 1개는 앞 기록과 같은 동작인 "월 대소문자 무시"), 리뷰가 찾은 "CLI가 기준을 extended로 고정"도 실패한다.

  | 변이 | 실패 테스트 수 |
  | --- | --- |
  | extended 당일 통과(< 대신 <=) | 3 |
  | 60일 대신 59일 | 8 |
  | 60일 대신 61일 | 8 |
  | standard가 연장 종료일 사용 | 8 |
  | standard가 60일 빼지 않음 | 8 |
  | 속성 줄 검사 빠짐 | 4 |
  | 한 줄 여러 칸 허용 | 1 |
  | 칸 수 배수 검사 빠짐 | 1 |
  | 버전 칸 포함 비교 | 1 |
  | 버전 칸 역따옴표 없이도 | 1 |
  | 근사값 구분 빠짐 | 2 |
  | 없는 날짜 허용 | 6 |
  | 표준·연장 칸 뒤바뀜 | 7 |
  | 표준 칸 대신 EKS 릴리스 칸 | 18 |
  | 달력 표 여럿이면 첫 표 | 1 |
  | 행 여럿이면 첫 행 | 1 |
  | 월 대소문자 무시 | 0 |
  | 일 앞 0 허용 | 1 |
  | 머리 칸 대소문자 무시 | 1 |
  | 머리 칸 앞 4개만 | 1 |
  | 여닫는 줄 홀수 허용 | 1 |
  | 커밋 대문자 허용 | 1 |
  | 커밋 접두만 | 2 |
  | 오늘 날짜 없는 날 허용 | 3 |
  | 수준 앞뒤 공백 허용 | 3 |
  | 수준 대소문자 무시 | 2 |
  | HTTP 상태 무시 | 1 |
  | digest 대소문자 무시 | 1 |
  | digest trim | 2 |
  | digest 불일치여도 내용 반환 | 1 |
  | CLI가 기준을 extended로 고정 | 2 |
  | CLI가 기준을 standard로 고정 | 2 |
  | CLI가 오늘 인자 무시 | 1 |
  | 워크플로 기준 두 값 맞바꿈 | 1 |
  | 워크플로 수동 실행은 extended | 1 |
  | 워크플로 테스트 단계에서 CLI 테스트 빠짐 | 1 |
  | 워크플로 받기 단계 빠짐 | 1 |
  | 행 나누기를 6칸씩 | 21 |
