# T161 — app.test의 응답 검사가 스키마에 없는 키를 지우지 않고 잡게 한다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-13
- 완료: 2026-12-13

## 배경

`apps/bff/src/app.test.ts`의 `unwrapTrpcData`는 응답 본문을 `v.parse(schema, data)`로만 읽는다. valibot `object`는
스키마에 없는 키를 결과에서 지운다(공식 문서 api/object: "This schema removes unknown entries."). 그래서 응답에 스키마 밖
필드가 섞여도 이 헬퍼를 거친 테스트는 그 필드를 보지 못한다. main `927bf3d`에서 `task.createProject`가 `project`에
`syncSeq`를 섞어 내려도 app.test는 71 pass / 0 fail이다(40회차 리뷰 지적). 메모리 저장소가 태스크에 `userId`를 남기거나
`auth.getCurrentUser`의 `user`에 필드가 하나 더 붙어도 마찬가지로 0 fail이다.

## 작업 내용

- `apps/bff/src/app.test.ts`만 바꾼다.
  - `unwrapTrpcData`: 검증한 값이 받은 값과 같은지(`toStrictEqual`) 확인한 뒤 돌려준다. 받은 값에 스키마 밖 키가 있으면
    검증한 값에서 지워져 둘이 달라지므로 실패한다. 공유 스키마(`projectSchema` 등)가 `object`라 중첩된 키도 같은 방법으로 잡힌다.
  - 이 규칙으로 드러난, 응답 일부만 적은 호출부 3종을 실제 응답 모양으로 바꾼다.
    - `pub.appConfig`: `v.object({ version })` → `appConfigResponseSchema`.
    - `task.createProject` 두 곳: 파일 상수 `createProjectResponseSchema`(`project`, `syncSeq`)로 통일.
    - `auth.refresh` 두 곳: `tokenPairSchema` → 파일 상수 `nativeRefreshResponseSchema`(`refreshResponseSchema`에 토큰을 필수로).

기각한 대안: 공유 응답 스키마를 `strictObject`로 바꾸기. 앱 코드의 응답 해석까지 바뀌어 이 태스크의 목적(테스트) 밖이다.
테스트 쪽에서 최상위만 `strictObject`로 감싸면 중첩된 공유 스키마의 키는 여전히 지워진다.

바뀌지 않는 것: 앱 코드, API, 화면, 공유 스키마. `unwrapTrpcData`를 거치지 않는 응답 읽기(다른 테스트 파일, 상태 코드만 보는
`task.create` 호출 등)는 이 검사 밖이다.

## 완료 기준

- [x] `task.createProject`가 `project`에 `syncSeq`를 섞기, 메모리 저장소 태스크에 `userId` 남기기, `getCurrentUser`의
  `user`에 필드 더하기가 각각 실패한다(main `927bf3d`의 app.test는 셋 다 통과)
- [x] 호출부 3종 중 하나를 옛 일부 스키마로 되돌리면 정상 코드에서도 실패한다
- [x] bff typecheck, `biome check`, lint:deps, bff 전체 테스트 통과(PG_TEST_URL, REDIS_URL)

## 대화 기록


> **사용자**: 좋아 계속하고싶어 이번엔 리퍅토링이 아니라 기존 기능의 성능 개선 또는 문제해결 그리고 사람 인지부하 고려된 코드 그리고 가독성과 확장성을 고려하도록 갸선하고싶다. 리팩토링이 아님 화면의 기능 변경은 없고 내부 동작이 달라져도됨 이때 작업 원칙과 코드 작성원칙은 리팩토링과 같음 내가 멈추라고 할때까지하자
>
> [중략]
>
> **사용자**: 멈춘 회차를
> 계속해보자 멈추는건 내가 지시하겠음
>
> [중략]
>
> **사용자**: 앞으로 3개의 회차만 더하고 멈추자

## 작업 로그

- 2026-12-13: 아키텍처 설계(41회차). 초안 diff를 main 927bf3d에 적용해 확인했다.
- 2026-12-13: 구현. 초안 diff를 그대로 적용했다. app.test(Redis 7)로 변이를 확인했다: `createProject`가 `project`에
  `syncSeq` 섞기 8 fail, 메모리 저장소 `toTask`가 `userId` 남기기 12 fail, `getCurrentUser`의 `user`에 필드 더하기 3 fail
  (main 927bf3d의 app.test는 셋 다 0 fail). 호출부를 옛 일부 스키마로 되돌리면 appConfig 1, refresh 2, createProject 8 fail.
- 2026-12-13: 검증. bff typecheck, `biome check`, lint:deps 통과, bff 전체 640 pass / 0 fail(PG16·Redis 7 로컬, 전용 테스트 DB).
