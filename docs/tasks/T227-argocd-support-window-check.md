# T227 — 설치한 Argo CD 마이너의 지원 기간을 고정한 일정표 원문으로 CI가 지킨다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-21
- 완료: 2026-12-21

## 배경

Argo CD 버전은 T224에서 차트 10.11.7 + 이미지 태그 `v3.5.13`으로 정했다. `docs/operations/deployment.md` "Argo CD 버전 (T224)" 규칙 1은
"최신 마이너 세 개에만 패치"를 근거로 마이너를 고르게 하지만, 지금 마이너가 그 셋 안에 언제까지 있는지는 CI가 보지 않았다.
지원 밖 마이너는 보안 패치가 없다. 74회차 아키텍처 설계가 T225(EKS 지원 기간)와 같은 구조로 이 태스크를 정했다.

근거 원문(2026-12-21에 직접 받아 확인):

| 위치 | 내용 |
| --- | --- |
| argoproj/argo-cd `docs/developer-guide/release-process-and-cadence.md` | 커밋 `c61503c21e927d3fd9152f329cdc932a0e5c810d`(2026-09-10, master에서 이 파일을 마지막으로 바꾼 커밋. master를 2026-08-01 이후로 받아 `git log -- <경로>`로 확인), 10,182바이트, sha256 `80082395d9b0d0fd56966151c831eee8e91b53a1f6c65a2004c48e8f2d6c4d7f`. master 머리의 같은 파일과 sha256이 같다 |
| 같은 파일 9~30행 "Schedule" 표 | 머리 `\| Release \| Release Candidate 1 \| General Availability \| Release Champion \| Release Approver \| Checklist \|`, v4.0~v2.6 20행. v3.9·v3.8 행은 칸이 넷(뒤가 빔). GA 꼴 "Tuesday, Aug. 4, 2026", "Tuesday, May 6, 2025"(점 없음), "Tuesday, May. 4, 2027". v2.11 행 Release Candidate 1 칸은 "Friday, Apr. 5,  2024"(공백 두 칸) |
| 같은 파일 32행 | "Actual release dates might differ from the plan by a few days." |
| 같은 파일 38행 | "A minor Argo CD release occurs four times a year, once every three months." |
| 같은 파일 53~55행 | "Only the three most recent minor versions are eligible for patch releases. Versions older than the three most recent minor versions are considered EOL and will not receive bug fixes or security updates." |
| argo-cd master `SECURITY.md` "Supported Versions" | "We currently support the last 3 minor versions of Argo CD with security and bug fixes." 위 문장과 같은 내용이다 |
| argo-cd `v3.5.13` 태그의 같은 파일 | 표가 v3.6까지라 3.5 판정에 필요한 3.7·3.8 행이 없다. 그래서 태그가 아니라 기본 브랜치 커밋으로 고정한다 |
| GFM 명세 0.29 "Tables (extension)" | 칸은 이스케이프하지 않은 `\|`로 나누고 앞뒤 `\|`는 선택, 칸 앞뒤 공백은 무시. 구분 행 칸은 하이픈과 선택적 앞뒤 콜론뿐이고 머리 행과 칸 수가 같아야 표가 된다. 표는 빈 줄이나 다른 블록 시작에서 끝난다 |
| terraform-provider-helm v3.3.0(lock) `docs/resources/release.md` | 61행 "`values` (List of String) List of values in raw yaml format to pass to helm". 52·55·56행 `set`·`set_list`·`set_sensitive` "Custom (list/sensitive) values to be merged with the values". 53행 `set_wo`는 쓰기 전용. 40행 `postrender` |
| Terraform v1.14 "Use temporary write-only arguments" | "without persisting those values to state or plan files" |

## 작업 내용

목적 하나: 설치한 Argo CD 마이너가 패치 지원(최신 세 마이너) 안에 있는지 고정한 원문 일정표로 CI가 지킨다.

1. Argo CD 이미지 태그를 `deploy/terraform/argocd-values.yaml`(새, `global.image.tag: v3.5.13`)로 옮기고 `addons.tf`는
   `values = [file("${path.module}/argocd-values.yaml")]`로 넘긴다. CI가 이 파일을 읽는다. 73회차 결정(변수가 아니라 리터럴, tfvars로 덮지 못하게)은 그대로다.
2. `deploy/terraform/tests/chart_versions.tftest.hcl`에 `argocd_values_come_only_from_values_file` run(plan): values가 하나이고, 그 `global.image.tag`가
   `argocd-values.yaml`과 같고, `set`·`set_list`·`set_sensitive`가 null이다. 개발이 설계에 보탠 것: 셋은 values 위에 값을 덮으므로 values만 같아서는
   "실제 설치 값 = 파일"이 성립하지 않는다(아키텍처 동의). null인지 빈 집합인지는 짐작하지 않고 CI plan에서 확인했다(작업 로그).
   `set_wo`는 plan에 값이 남지 않고 `postrender`는 효과를 plan에서 알 수 없어 확인하지 않는다(문서에 적음).
3. `scripts/ci/pinned-argocd-release-schedule.ts`(새): `{ commit, path, sha256 }`. `fetch-argocd-release-schedule.ts`(새)는 `pinned-download.ts`의 `downloadPinned`를 쓴다.
4. 공용 도우미: `eks-version-support.ts`의 `utcDay`·`isoDate`·`parseIsoDate`를 새 `scripts/ci/utc-date.ts`로 옮기고 `weekdayOf`를 더했다.
   커밋 SHA 형식 검사는 `pinned-download.ts`의 `commitShaError`로 옮겼다. 고정 이유 문구는 소스마다 붙인다
   (EKS "저장소에 태그가 없어 커밋으로 고정한다", Argo CD "일정표는 기본 브랜치에서 고쳐지고 릴리스 태그의 사본에는 그 뒤 마이너 일정이 없어 커밋으로 고정한다").
   EKS 쪽 출력·오류 문구는 한 글자도 바뀌지 않았다(기존 EKS 테스트가 그대로 통과). `parseIsoDate` 테스트는 `utc-date.test.ts`로 옮겼다.
5. `scripts/ci/argocd-support.ts`(새, 순수 함수):
   - `readReleaseSchedule(markdown)`: 앞 세 머리 칸이 정확히 Release / Release Candidate 1 / General Availability인 줄이 정확히 하나, 다음 줄이 머리와 칸 수가 같은 구분 행,
     본문은 빈 줄 전까지. 칸이 셋보다 적은 행은 GFM상 빈 칸이 되지만 판정에 쓰는 칸이 비는 것이라 오류. Release 칸 `^v(0|[1-9]\d*)\.(0|[1-9]\d*)$`, 같은 릴리스 두 행 오류.
     GA 칸 "<요일>, <월 세 글자>[.] <일>, <연도>"(공백 연속 허용), 실제 날짜이고 요일이 맞아야 한다(원문 40개 날짜 모두 요일이 맞는다). Release Candidate 1 칸은 읽지 않는다.
   - `readInstalledMinor(documents)`: 객체 문서 하나이고 정확히 `global.image.tag` 하나만 가지며(리뷰 R1), 태그가 정확히 `v<주>.<부>.<패치>`(T224 규칙 2, 프리릴리스·빌드 없음).
     YAML은 저장소 규칙대로 `rendered-manifest.ts`의 `readResources`로 읽는다(`rendered-manifest.test.ts` "YAML 읽기는 한 곳에만").
   - `supportResult(minor, schedule, today, level)`: 주·부가 모두 같은 행을 지금 마이너로 찾고, (주, 부) 숫자 순으로 정렬해 지금 마이너보다 새 것들을 얻는다. `eol`은 셋째로 새 마이너 GA 예정일부터,
     `oldest`는 둘째로 새 마이너 GA 예정일부터 실패. 지금 마이너 행이 없거나 더 새 마이너가 둘보다 적으면 판정하지 않고 실패한다.
     통과·실패 문구가 두 날짜를 모두 적으므로 기준과 상관없이 두 날짜가 모두 있어야 판정한다.
6. `scripts/ci/check-argocd-support.ts <일정표> <values> <오늘> <eol|oldest>`(새). `security.yml`에 `Argo CD version support` job:
   단위 테스트 → 원문 받기 → 검사. 기준은 EKS job과 같은 꼴의 식(PR·main 푸시 = eol, schedule·workflow_dispatch = oldest).
   `check-pr-workflow-keys.test.ts`의 저장소 워크플로 job 수를 6 → 7로 고쳤다.
7. `docs/operations/deployment.md`: "Argo CD 버전 (T224)" 절의 values 위치와 CI 범위 문장, 새 절 "Argo CD 지원 기간 (T227)". `variables.tf` `argocd_chart_version` 설명의 파일 이름.

하지 않은 것: Argo CD 버전 변경(3.6은 다음 후보), 차트 appVersion·kustomize 바인딩, 쿠버네티스 버전 관련 파일(같은 회차 T226).

## 완료 기준

- [x] 로컬: 새 테스트와 EKS 테스트 통과
- [x] 로컬 변이가 모두 테스트를 실패시킨다(작업 로그)
- [x] CI 실측: 실제 원문으로 두 기준 통과, set 계열의 plan 값 확인, terraform 바인딩 변이가 실패
- [x] CI: 임시 단계를 지운 뒤 PR에 걸리는 모든 job 초록

### 리뷰 반영

- R1: 차트 10.11.7은 컴포넌트별 태그를 먼저 쓴다(`templates/argocd-server/deployment.yaml` 73행
  `{{ default (include "argo-cd.defaultTag" .) .Values.server.image.tag }}`, `templates/argocd-application-controller/statefulset.yaml` 79행 같은 꼴,
  `_common.tpl` 38행 `{{- default .Chart.AppVersion .Values.global.image.tag }}`). 그래서 values 파일에 `server.image.tag` 같은 줄이 들어가면 검사는
  `global.image.tag`로 통과하고 실제로는 다른 버전이 깔린다. values가 정확히 `global.image.tag` 하나만 가질 때만 판정하고, 다른 키가 있으면 실패한다.
- R2: 고정 일정표에 v2.6~v2.14와 v3.x가 함께 있어 주 번호 비교가 빠지면 v3.6을 v2.6 행으로 잘못 판정할 수 있다. 같은 부 번호에 주 번호만 다른 행(v2.6·v3.6)을 함께 둔 테스트를 더했다.

## 대화 기록

> **사용자**: 다음 두회차 진행
>
> **Claude(개발)**: T227 설계 동의합니다. 바로 구현합니다.
>
> 원문은 다시 확인했어요.
> - **일정표 원문:** c61503c 커밋 파일과 지금 master 파일의 sha256이 모두 80082395…d4d7f로 같습니다. "three most recent minor versions" 문장과 날짜 꼴(점 있는 월과 없는 월, "Apr. 5,  2024"의 공백 두 칸)도 노트와 같습니다. SECURITY.md "Supported Versions"의 "last 3 minor versions"도 같은 내용입니다.
> - **values 근거:** helm 공급자 v3.3.0 release.md 61행 `values` 문장이 노트와 같습니다.
>
> 설계에 보강 하나를 넣겠습니다. 같은 문서 52·55·56행을 보면 `set`·`set_list`·`set_sensitive`도 values 위에 값을 덮습니다. 그래서 values만 같아서는 "실제 설치 값 = 파일"이 성립하지 않습니다. 바인딩 run에 세 값이 null인지도 확인하는 assert를 넣겠습니다. plan에서 볼 수 없는 `set_wo`(쓰기 전용)와 `postrender`는 확인하지 않는다고 문서에 정확히 적겠습니다.
>
> 공용 커밋 검사는 문구 앞부분만 공용으로 두고, 이유 문구("저장소에 태그가 없어…")는 소스마다 붙입니다. 그래서 EKS 문구는 한 글자도 바뀌지 않습니다.
>
> **Claude(코디네이터)**: 아키텍처가 보강에 동의. 조건 하나: set·set_list·set_sensitive가 null인지 빈 집합인지는 짐작하지 말고 CI plan에서 실제로 나온 값을 보고 그 꼴 하나로 assert한다(try 등으로 두 꼴을 함께 받지 않음). 변이 시험으로 set에 global.image.tag를 하나 넣었을 때 테스트가 실패하는지 확인해라. set_wo·postrender는 plan에서 볼 수 없다고 문서화하는 것은 동의. 공용 커밋 검사는 말한 대로(앞부분만 공용, 이유 문구는 소스별, EKS 문구 불변).

> **Claude(코디네이터, 리뷰 전달)**: 리뷰 결과(상세: PR #242 리뷰 코멘트), 필수 2건. R1: 검사는 values 파일의 global.image.tag만 읽는데, 차트 10.11.7은 server.image.tag·controller.image.tag 같은 컴포넌트별 값을 먼저 쓴다(차트 템플릿 server 73행, controller 79행). 같은 파일에 그런 줄이 들어가면 검사는 3.5로 통과하고 실제로는 다른 버전이 설치된다. 제안: values 파일이 정확히 { global: { image: { tag } } } 꼴일 때만 판정하고 다른 키가 있으면 실패, 문서 문장도 그 범위로. R2: 주 버전 비교를 빼도 테스트가 모두 통과한다(고정 일정표에 v2.6~v2.14가 있어 v3.6이 v2.6으로 잘못 판정될 수 있음). 같은 부 번호에 주 버전만 다른 행(v2.6과 v3.6)을 함께 두는 테스트를 추가. 동의·이견을 보고하고, 반영하면 PR 코멘트로 남긴 뒤 CI 초록 후 보고해라. 각 지적에 대응하는 변이에서 새 테스트가 실패하는지도 확인해라.

## 작업 로그

- 2026-12-21: 원문을 커밋 `c61503c…`과 master 머리 두 곳으로 받아 sha256이 같음을 확인했다. argo-cd master를 blob 없이 2026-08-01 이후로 받아
  `git log -- docs/developer-guide/release-process-and-cadence.md`로 이 커밋이 이 파일을 마지막으로 바꾼 커밋임을 확인했다. v3.5.13 태그 사본은 표가 v3.6까지다.
  받은 원문으로 CLI를 돌려 2026-12-21에 eol(마감 2027-05-04)·oldest(마감 2027-02-02) 모두 통과, 2027-02-02 oldest 실패를 확인했다.
- 2026-12-21: CI 임시 단계(지움, 사본은 개발 노트 폴더 `T227-terraform-measure-step.yml.txt`)로 terraform 바인딩을 측정했다.
  지금 설정에서 `set == null && set_list == null && set_sensitive == null` assert가 plan에서 통과했다(빈 집합이었다면 null 비교가 실패한다).
  `addons.tf` 변이 6개 중 `set`에 `global.image.tag` 넣기, `set_list` 하나, `set_sensitive`에 `global.image.tag` 넣기, values를 다른 태그의 인라인 yamlencode로,
  values 두 번째 항목 추가 5개가 이 run을 실패시켰다. 나머지 1개(같은 태그 `v3.5.13`의 인라인 yamlencode)는 실제 설치 값이 파일과 같아 통과하는 것이 맞다.
  `path.module`은 테스트 assert에서 루트 모듈(`deploy/terraform`)을 가리킨다(이 run이 통과).
- 2026-12-21: 로컬 코드 변이 28개(eol이 둘째 마이너·oldest가 셋째 마이너, 정렬 없음·문자열 정렬, 요일 검사 빠짐, 점 있는 월만·없는 월만, 칸 수 적은 행 통과,
  이스케이프 무시, 빈 줄에서 안 끝남, 구분 행 검사·칸 수·칸 꼴, 중복 허용, 마감 당일 통과, 표 여럿 허용, 프리릴리스 태그, values 문서 여럿, 연속 공백 거부,
  RC1 칸을 GA로, Release 앞자리 0, 셋째 마이너 없음 허용, CLI 기준·오늘 고정, 워크플로 기준 맞바꿈·values 경로, 없는 날짜 허용, EKS 커밋 문구 변경)가
  모두 테스트를 실패시켰다. 처음 돌렸을 때 살아남은 "구분 칸 꼴 느슨"과 "GA 칸 연속 공백 거부"에 테스트를 더했다(스크립트 사본 `T227-mutations.py.txt`).
- 2026-12-21: 리뷰 R1·R2 반영. 차트 10.11.7 압축본을 받아 위 템플릿 행을 확인했다. 변이 4개(R1: 다른 키 허용, 최상위 키 검사 빠짐 / R2: 같은 마이너 찾기에서 주 번호 빠짐,
  정렬에서 주 번호 빠짐)가 새 테스트를 실패시켰다. 앞의 28개를 합쳐 32개 모두 테스트를 실패시킨다.
