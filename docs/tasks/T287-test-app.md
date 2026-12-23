# T287 — BFF 테스트의 앱을 한 곳에서 조립한다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-23
- 완료: 2026-12-23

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

### 바뀌는 동작

제품에는 없다. 로거를 넘기지 않던 테스트(`app`의 일부와 `password-policy`)가 화면에 찍던 로그가 사라진다. 여덟 파일의 출력은 390줄에서 284줄로 준다.

## 확인한 것

작업 환경에 `node_modules`가 없어 CI 임시 커밋으로 쟀고(실행 51283940604), 임시 파일은 되돌렸다. 잰 뒤에 바뀐 코드는 없다.

- **여덟 파일의 테스트 246개가 앞뒤 모두 통과하고, 이름 목록이 같다.** 타입 검사, Biome, 의존 규칙도 통과한다.
- **`createApp`을 부르는 곳은 `index.ts`와 `testing.ts` 둘뿐이다.**
- **`testing.ts`를 가져오는 것은 이 여덟 파일뿐이다.**
- **변이 17개 가운데 13개가 실패한다.**
  - 테스트가 잡는 것 아홉: `userReader`가 다른 저장소, `taskSync`가 다른 업무 또는 프로젝트 저장소, seq 카운터가 따로, 업무 한도와 프로젝트 한도, 받은 사용자 저장소를 버림, 넘긴 의존이 기본값에 덮임, 액세스 토큰 수명
  - 타입 검사가 잡는 것 넷: 저장소를 빠뜨림, `users`만 넘김, `setup`과 `setupSql`에 `users`를 넘김
  - 통과하는 것 넷: 갱신 토큰의 유휴 수명과 절대 수명, 요청 한도 저장소를 둘로 나눔, 기본 로거를 뺌

통과하는 넷은 여덟 파일에 그 값에 기대는 테스트가 없기 때문이다. 옛 코드와 같은 값을 넘기는지는 코드를 견주어 확인했다. 갱신 토큰 수명은 저장소를 직접 만드는 테스트(`adapters.test.ts` 등)가 본다. 기본 로거를 빼면 `createApp`의 기본 로거가 화면에 찍을 뿐이다.

## 한계

- 타입 검사는 저장소를 빠뜨린 것을 막는다. `testApp({ config, ...stores, users: 다른 것 })`처럼 펼친 뒤 하나만 바꾼 것은 막지 못한다. `app.security`가 고장 난 `userReader`를 끼울 때처럼 일부러 쓰는 자리가 있어서다.
- `testApp`에 `accessTokens`, `sync`, `rateLimiters`를 `undefined`로 넘겨도 타입 검사를 통과하고, 그 값이 기본값을 덮는다. 지금 이렇게 부르는 테스트는 없다.
- 제품 코드가 `testing.ts`를 가져오는 것을 막는 규칙은 없다. 전부터 있던 `testing.ts` 넷도 같다.
- 메모리 저장소와 SQL 저장소의 동작이 같은지는 여기서 보지 않는다.
- 로그를 모으는 로거가 테스트마다 따로 있는 것은 그대로다.

## 완료 기준

- [x] `createApp`을 부르는 곳이 `index.ts`와 `testing.ts` 둘뿐이다
- [x] 여덟 파일의 테스트 이름과 수가 앞뒤로 같다
- [x] 저장소의 이음, 업무와 프로젝트 한도, 액세스 토큰 수명, 덮어쓰기 순서를 어긋나게 하면 테스트나 타입 검사가 실패한다
- [x] 타입 검사, Biome, 의존 규칙이 통과한다(BFF 전체 테스트는 PR의 CI에서 확인한다)

## 대화 기록

> **사용자**: 주간한도 90프로까지 진행해보자

> **사용자**: 회차에 4개를 수향하도록하고 3,4번같은 내용도 골고르 포함시키도록하자 지금은 너무 편향됨

> **Claude(코디네이터, 설계 전달)**: load28/tooday 96회차 T287의 개발 세션입니다. BFF 테스트 여덟 파일이 열 번 따로 적는 앱 조립을 함수 둘(memoryStores, testApp)로 모읍니다. 제품 코드는 바꾸지 않습니다. 96회차에서 가장 먼저 머지할 PR입니다. [중략]
>
> 1. 설계와 시안을 최신 main(5c2154b 이후)과 대조하고 "설계 동의" 또는 이견을 근거와 함께 reply로 알립니다. 동의하면 답을 기다리지 말고 이어서 구현합니다.
> 2. 구현, 테스트, 태스크 문서(docs/tasks/T287-*.md)와 docs/tasks/index.md의 행(번호순)을 저장소의 기존 형식대로 씁니다. 테스트 이름과 수가 앞뒤로 같은지, 새 함수가 연결을 절반만 이어도 실패하는지 변이로 확인합니다. [중략]

> **Claude(개발)**: **T287 설계에 동의하고, 바로 구현합니다.** 시안은 main 5c2154b에 그대로 적용됩니다. CI 기록에서도 246개 통과, 같은 이름, 변이 11개 실패를 확인했습니다.
>
> 시안에서 세 가지를 고치거나 더합니다.
>
> - **`app.test.ts`의 덮어쓰기 범위:** 시안의 `Partial<AppDeps>`로는 `setup({}, { users })`가 타입을 통과하고, `userReader`는 옛 저장소를 봅니다. 이 PR이 막으려는 어긋남이라, 지금 쓰는 `logger`, `refreshTokens`, `readiness`만 받게 좁힙니다. `setupSql`은 `logger`만 받습니다.
> - **변이 추가:** 갱신 토큰 수명 둘, 한도 저장소, 기본 로거는 재지 않아서 함께 재겠습니다.
> - **문서의 한계:** 타입 검사는 저장소를 빠뜨린 것을 막습니다. `{ ...stores, users: 다른 것 }`처럼 펼친 뒤 하나만 바꾼 것은 막지 못한다고 적겠습니다.

> **Claude(리뷰)**: [중략]
>
> **S1. 문서의 한계에 한 줄을 더하면 정확해집니다.** `testApp`은 `accessTokens`, `sync`, `rateLimiters`에 `undefined`를 넘겨도 타입 검사를 통과합니다. `testApp({ config, ...stores, sync: undefined })`로 확인했습니다. 이때 `undefined`가 기본값을 덮습니다. [중략]

> **Claude(코디네이터)**: #300 리뷰에 필수는 없고 제안이 하나 있습니다(PR 코멘트 issuecomment-7985792792). [중략] 동의하시면 문서 한 줄만 더해 올리고 새 head를 바로 알려 주세요. 타입으로 간단히 막을 방법이 있다고 보시면 근거와 함께 알려 주시되, tsconfig를 바꾸는 일은 이 PR에 넣지 마세요. [중략]

## 작업 로그

- 2026-12-23: `memoryStores`와 `testApp`을 만들고 테스트 여덟 파일을 바꿨다. 앞뒤의 테스트 이름을 견주고 변이 17개를 CI에서 잰 뒤 임시 커밋을 되돌렸다.
- 2026-12-23: 리뷰의 제안을 받아 `undefined`를 넘길 때의 한계를 적었다. 코드는 그대로다.
