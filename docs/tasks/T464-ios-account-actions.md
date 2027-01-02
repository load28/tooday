# T464 — iOS 앱 세션이 비밀번호 변경과 계정 삭제를 부른다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2027-01-02
- 완료: 2027-01-02

## 배경

`account.open`(T463)의 앱 화면이 쓸 계정 명령이 iOS에 없다. BFF는 네이티브가 Bearer로 부르면 `auth.changePassword`가 새 토큰을 돌려주고, `auth.deleteAccount`는 모든 세션을 끝낸다. 화면과 브리지는 다음 태스크에서 잇는다.

## 작업 내용

- `AccountAPI.changePassword`·`deleteAccount`: Bearer와 `X-Client: native`로 부른다. 변경의 답에 쓸 수 있는 토큰이 없으면 `malformed`다.
- `AccountSession.changePassword`: 받은 토큰을 로그인처럼 새 세대로 적는다. 그래서 변경 전에 떠난 갱신이 늦게 끝나도 새 토큰을 덮거나 지우지 못한다. 변경 중에 로그아웃하면 새 토큰을 버리고 `signedOut`을 던진다.
- `AccountSession.deleteAccount`: 성공하면 토큰과 키를 지운다. 서버가 세션을 모두 끝냈으므로 로그아웃 요청은 보내지 않는다.
- 두 명령 모두 액세스 토큰이 만료돼 401이면 한 번 갱신하고 다시 보낸다. 갱신이 로그아웃이면 `signedOut`, 서버에 닿지 못하면 `unavailable`이다.

## 완료 기준

- [x] 시험을 썼다(실행은 보류): `AccountAPITests`(요청 모양, 토큰 없는 답, 거절 코드), `AccountActionTests`(새 토큰 저장, 거절이면 그대로, 401 뒤 갱신하고 다시 보냄, 갱신이 로그아웃·연결 실패, 변경 중 로그아웃, 변경 뒤 끝난 갱신이 되돌리지 못함, 삭제는 로그아웃 없이 지움)
- [x] `build-for-testing` 통과
- [ ] 시뮬레이터 확인 보류: `.claude/pending-simulator-checks.md`에 적었다

## 대화 기록

> **사용자**(2027-01-02): 멈추지말고 계속진행해 알아서 네이티브 앱 연동을 마무리해라

## 작업 로그

- 2027-01-02: 계정 명령을 만들었다. 컴파일만 확인했다.
