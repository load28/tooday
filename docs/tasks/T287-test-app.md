# T287 — BFF 테스트의 앱을 한 곳에서 조립한다

- 상태: 진행중 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-23
- 완료: -

## 배경

앱을 띄우는 BFF 테스트 여덟 파일이 `createApp`에 넘길 저장소와 의존을 저마다 조립한다. 자리는 열 곳이고(main 5c2154b 기준, 모두 `apps/bff/src/`), `setupSql`을 뺀 아홉 곳은 메모리 저장소를 끼우는 코드가 되풀이된다.

`app.test.ts:65`와 `:94`(`setupSql`), `app.security.test.ts:45`, `auth-abuse.test.ts:71`, `auth-cookie-prefix.test.ts:45`, `change-password.test.ts:65`, `multi-instance.test.ts:66`과 `:232`, `password-policy.test.ts:28`, `resource-protection.test.ts:63`

- 테스트가 무엇을 바꿔 끼우는지(느린 해시, SSE 자리, 브로커)가 바꾸지 않는 줄에 묻힌다. `app.test.ts`는 자리를 맞추려고 `setup({}, undefined, undefined, readiness)`처럼 부른다.
- 메모리 저장소끼리 이어지는 규칙을 손으로 지킨다. 업무와 프로젝트는 seq 카운터를 함께 쓰고, `users`와 `userReader`는 같은 저장소이고, `taskSync`는 그 업무와 프로젝트를 읽는다. 어긋나도 타입은 맞는다.
- `AppDeps`에 필수 의존을 하나 더하면 열 곳을 고친다.
- 조용한 로거를 `multi-instance`와 `auth-cookie-prefix`, `app.security`가 다시 적는다. `platform/testing.ts`의 `silentLogger`와 같다.

## 작업 내용

목적 하나: 테스트용 앱의 조립을 `apps/bff/src/testing.ts`에 한 번만 적는다. 테스트에는 바꿔 끼우는 것만 남긴다. 제품 코드는 바꾸지 않는다.

| 함수 | 하는 일 |
| --- | --- |
| `memoryStores(config, users?)` | 서로 이어진 메모리 저장소 여섯을 만든다. 한도와 수명은 `config`에서 온다 |
| `testApp({ config, 저장소 여섯, ...나머지 })` | 나머지 의존(액세스 토큰, 브로커, 요청 한도, 조용한 로거)의 기본값을 채워 `createApp`을 부른다. 넘긴 것이 기본값을 이긴다 |

파일 이름은 `platform/testing.ts`, `platform/config/testing.ts`, `platform/db/testing.ts`와 같은 규칙이다. 앱과 모듈을 함께 알아야 하므로 `platform` 안에는 둘 수 없다(의존 규칙 `bff-platform-no-modules`).

저장소 여섯은 필수 인자다. `testApp`이 저장소까지 기본값으로 만들면, `users`만 넘기고 `userReader`를 빠뜨린 앱이 말없이 두 저장소를 본다. SQL 저장소를 끼우는 `setupSql`과 `change-password`도 같은 함수를 쓴다.

`app.test.ts`의 `setup`과 `setupSql`은 `(설정 덮어쓰기, 의존 덮어쓰기)` 꼴로 같아진다. 의존은 테스트가 실제로 바꾸는 것만 받는다. `setup`은 `logger`, `refreshTokens`, `readiness`이고 `setupSql`은 `logger`다.

### 기각한 대안

- 함수 하나에 옵션으로 두기: 저장소를 빠뜨린 것을 타입 검사가 막지 못한다.
- `app.test.ts`의 `setup`이 `Partial<AppDeps>`를 받기(시안): `setup({}, { users })`가 타입 검사를 통과하고 `userReader`는 옛 저장소를 본다.
- 제품 코드 `createApp`에 기본값 두기: 운영에서 빠뜨린 의존이 조용히 메모리로 돈다.
- 요청을 만드는 `post`, `signup`도 함께 모으기: 파일마다 헤더(Origin, IP, 네이티브)가 테스트의 전제라 다르다.

