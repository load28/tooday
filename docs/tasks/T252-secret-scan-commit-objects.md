# T252 — 비밀값 검사가 커밋과 태그 객체도 본다

- 상태: 진행중 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-22
- 완료: -

## 배경

gitleaks의 git 검사는 더해진 줄만 규칙에 댄다. 커밋 메시지는 결과에 붙일 뿐 검사하지 않는다(v8.30.1 `sources/git.go`, `detect/detect.go`). T251도 이것을 한계로 적었다.
저장소가 공개라 메시지도 push한 순간 공개된다. squash 커밋의 본문은 PR의 내용을 옮겨 적는 자리라 값이 섞여 들어갈 수 있다.

CI에서 쟀다. 제목, 본문, 트레일러, 머지 메시지, 태그 메시지, 작성자 이름에 가짜 토큰을 넣으면 "Scan for secrets"는 모두 `no leaks found`로 끝난다.
GitHub의 [secret scanning 문서](https://docs.github.com/en/code-security/concepts/secret-security/secret-scanning)는 git 이력과 이슈·PR의 제목, 설명, 댓글을 든다. 커밋 메시지는 말하지 않아, 보는지 확인하지 못했다.

## 작업 내용

목적 하나: 검사하는 이력의 커밋과 태그 객체를 gitleaks가 모두 읽게 한다. 객체에는 메시지와 함께 작성자와 커미터의 이름과 메일이 들어 있다.

1. `.github/workflows/secrets.yml`
   - "Scan for secrets" 뒤에 "Scan commit and tag objects for secrets" 단계를 더한다. 범위의 객체를 git이 저장한 바이트 그대로 `<해시>` 이름의 파일로 쓰고 `gitleaks dir`로 검사한다.
   - 객체 목록은 변수에 먼저 담는다. `for … in $(git rev-list …)`로 쓰면 git이 실패해도 bash가 넘어간다.
   - `--filter=tree:0`은 파일과 폴더 객체를 빼고 커밋과 태그만 남긴다([rev-list](https://git-scm.com/docs/git-rev-list#Documentation/git-rev-list.txt---filterfilter-spec)). 태그 객체는 `--all`일 때 나온다.
   - 객체 폴더로 옮겨 가서 검사하므로 지문이 `<해시>:<규칙>:<줄>`이 된다. 예외는 커밋 하나에만 통한다. 저장소의 `.gitleaksignore`는 경로로 준다.
   - 객체들의 바이트 수와 gitleaks가 읽었다고 찍는 바이트 수(`scanned ~N bytes`)가 다르면 실패한다. gitleaks는 읽지 못한 파일을 건너뛰고 0으로 끝나기 때문이다.
   - `SCAN_RANGE`를 단계에서 job의 `env`로 옮긴다. 두 단계가 같은 범위를 한 곳에서 읽는다.
2. `.github/pr-tool-steps.yml`: 같은 단계와 job `env`의 이름.
3. `scripts/ci/secret-scan.test.ts`: 임시 저장소의 커밋이 메시지와 작성자를 고를 수 있다. 새 단계의 테스트를 더했다.
4. `docs/security/incident-response.md`: 새로 보는 것과 메시지에서 찾았을 때 할 일.

고르지 않은 대안:

- 메시지(`git log --format=%B`)만 파일로 쓰기: `PK\x03\x04`로 시작하는 메시지를 gitleaks가 압축 파일로 보고 0바이트만 읽는다. 작성자와 태그도 보지 못한다. 커밋 객체는 언제나 `tree `로, 태그 객체는 `object `로 시작한다.
- `gitleaks stdin`에 한꺼번에 넣기: 지문이 줄 번호뿐이라 커밋이 늘면 예외가 어긋난다. 커밋마다 따로 넣으면 지문에 커밋이 없고 gitleaks를 천 번 넘게 켠다.
- `commit-msg` 훅: push 전에 막지만 개발자마다 gitleaks를 설치해야 하고 건너뛸 수 있다. CI 검사를 대신하지 못한다.

### 한계

CI에서 잰 뒤 적는다.

## 완료 기준

- [ ] 제목, 본문, 지난 커밋, 머지 메시지, 작성자 이름, `PK\x03\x04`로 시작하는 메시지의 값을 push와 PR의 checkout, 두 범위에서 찾는다. 지문은 그 커밋의 해시로 시작하고 원문은 나오지 않는다
- [ ] 다른 브랜치의 커밋 메시지와 주석 달린 태그의 메시지는 `--all`에서만 찾는다
- [ ] 예외로 적은 메시지는 main을 머지한 뒤에도 PR의 머지 커밋에서도 초록이고, 같은 값이 든 다른 커밋은 실패한다
- [ ] 범위를 읽지 못하면 이유를 찍고 실패하고 gitleaks까지 가지 않는다
- [ ] 읽은 바이트 수가 범위에 있는 커밋과 태그 객체의 크기 합과 같고, 객체 하나라도 읽지 않으면 실패한다
- [ ] 파일 내용에만 있는 값은 새 단계가 찾지 않는다. 앞 단계의 몫이다
- [ ] 동작이 달라지는 변이가 CI에서 실패한다(작업 로그)

CI의 모든 job이 초록인지는 PR 체크에서 확인한다. 머지 조건이다.

## 대화 기록

> **사용자**: 한 회차르루더 해보자

> **사용자**: 주간한도 85프로까지 회차를 계속해라
>
> **Claude(개발)**: T252 설계에 동의하고, 바로 구현합니다.
>
> 작은 것 하나를 더합니다. 객체들의 바이트 수를 gitleaks가 읽었다고 찍는 바이트 수와 단계 안에서 비교해, 다르면 실패하게 합니다. 읽지 못한 파일을 건너뛰고 0으로 끝나는 한계가 이것으로 막히는지 CI에서 잰 뒤 결론을 보고하겠습니다.

## 작업 로그

- 2026-12-22: 검사 단계, 표, 테스트를 고쳤다. 실측은 CI 임시 커밋으로 하고 되돌린다.
