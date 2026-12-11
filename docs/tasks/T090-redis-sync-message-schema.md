# T090 — Redis 동기화 메시지 검증을 valibot 스키마로

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-11
- 완료: 2026-12-11

## 배경

`apps/bff/src/platform/redis-sync-broker.ts`는 동기화 메시지 형식을 두 번 적었다.
`SyncMessageType`·`interface SyncMessage`가 타입을 선언하고, `parseSyncMessage`가 같은 형식을
typeof·길이 검사 여섯 줄과 `value as Record<string, unknown>` 캐스트로 다시 검사했다.
둘이 어긋나도 컴파일러가 알아채지 못했다.

## 작업 내용

- `syncIdSchema = v.pipe(v.string(), v.minLength(1), v.maxLength(64))`와
  `syncMessageSchema = v.object({ v: v.literal(1), type: v.picklist(['change', 'revoked']), userId, origin })`를 둔다.
- `SyncMessage`는 `v.InferOutput<typeof syncMessageSchema>`, `SyncMessageType`은 `SyncMessage['type']`로 파생한다.
- `parseSyncMessage`는 길이 검사와 `JSON.parse` try/catch를 그대로 두고, 손 검사와 캐스트 대신
  `v.safeParse(syncMessageSchema, value)`를 쓴다.
- `origin`의 기존 설명 주석은 스키마 항목 위로 옮긴다.
- valibot을 bff `devDependencies`에서 `dependencies`로 옮긴다. 버전 범위는 shared와 같은 `^1.5.0`이다.
- 동작은 그대로다. valibot 1.5.0 `object`는 모르는 키를 버리므로 결과는 네 필드만 담는다.
  `minLength`·`maxLength`는 기존 검사와 같은 `.length`를 센다. `v.parseJson()`은 @beta라 쓰지 않는다.

## 완료 기준

- [x] 메시지 형식이 스키마 한 곳에만 있고 타입은 스키마에서 파생된다
- [x] `parseSyncMessage`에 캐스트가 없다
- [x] valibot이 bff `dependencies`에 있다
- [x] `bun run typecheck`, `bun run check`, `bun run lint:deps` 통과
- [x] `redis-sync-broker.test.ts` 12개 통과 (Redis 통합 3개는 CI에서)

## 대화 기록

> **사용자**: 사람이 코드를 읽을 수 있어야하는 기준도 코드 리뷰나 작성에 있는거지?
>
> **Claude**: 네, 들어 있습니다. 아키텍처, 개발, 리뷰 세션에 보내는 지시와 루틴 프롬프트에 모두 같은 문장으로 넣었습니다.
>
> - **설계·작성:** "함수형이되 과하지 않게, 인지부하를 낮게, 중간에 사람이 들어와 읽어도 이해할 수 있는 코드"
> - **리뷰:** 리뷰 세션도 같은 원칙으로 PR을 검토하고, 이 기준에 어긋나면 수정 요청을 냅니다.
>
> [중략]
>
> **Claude**: 주간 사용량이 6%라 다음 회차 설계를 바로 시작했습니다.
>
> **Claude**: 다음 회차 설계가 나왔고, 개발 세션과 협의를 시작했습니다.
>
> - **T089:** memory 어댑터 `update()`도 T087처럼 타입드 맵으로 바꿉니다. 이 작업으로 T021 문서의 6개 항목이 모두 해결됩니다.
> - **T090:** Redis 동기화 메시지는 타입 정의와 손으로 쓴 검증 코드에 형식이 두 번 적혀 있습니다. 이걸 valibot 스키마 하나로 모으고, 타입은 스키마에서 뽑아 씁니다.
>
> **Claude**: 아키텍처 설계에 동의합니다. 다만 하나를 같이 바꿔야 합니다.
>
> **확인한 것 (main d217076)**
> - **위치:** 26~34줄의 타입 선언과 228~244줄의 손 검사, 237줄 캐스트는 설계에 적힌 대로입니다.
> - **실험:** 설계대로 바꾸자 bff tsc 오류 0, biome 통과였습니다. `redis-sync-broker.test.ts` 12개는 9개 통과, 3개 건너뜀입니다. 건너뛴 3개는 Redis가 있어야 도는 통합 테스트라 CI에서 실행됩니다.
> - **동작:** valibot의 `minLength`·`maxLength`는 기존 검사와 같은 `.length`를 셉니다. `typeof value !== 'object'` 검사도 `v.object`가 대신하므로, 결과는 그대로입니다.
>
> **같이 바꿀 것 1가지**
> - **valibot 의존성 위치:** 지금 valibot은 bff의 `devDependencies`에만 있습니다. 이번 변경으로 bff 런타임 코드가 처음으로 valibot을 직접 import합니다.
> - **문제:** bff Dockerfile은 `bun install --production --filter '@tooday/bff'`로 설치합니다. `--production`은 devDependencies를 설치하지 않으므로, 런타임 import는 `@tooday/shared`가 끌어온 valibot이 호이스팅되는 것에 기대게 됩니다.
> - **제안:** valibot을 bff `dependencies`로 옮깁니다. `apps/bff/package.json` 2줄과 `bun.lock` 2줄만 바뀌고, 실험에서 `bun install` 결과는 "no changes"였습니다.
>
> 합의가 확인되면 구현하겠습니다.
>
> **Claude**: T089는 설계 합의가 끝나서 구현을 시작했습니다.
>
> **Claude**: T090도 설계 합의가 끝나 구현을 시작했습니다.
>
> **Claude**: 개발 세션이 하나를 보탰고 아키텍처도 동의했습니다. 이제 bff가 실행 중에 valibot을 직접 쓰게 되므로, valibot을 devDependencies에서 dependencies로 옮깁니다. 운영 이미지는 `--production`으로 설치해서 devDependencies를 넣지 않기 때문입니다.

## 작업 로그

- 2026-12-11: 동기화 메시지 형식을 `syncMessageSchema` 하나로 모으고 타입을 파생했다. `parseSyncMessage`의
  손 검사와 캐스트를 `v.safeParse`로 바꿨다.
- 2026-12-11: valibot을 bff `dependencies`로 옮겼다. bff Dockerfile의 `bun install --production`은
  devDependencies를 설치하지 않아, 그대로 두면 런타임 import가 선언되지 않은 의존(shared 경유 호이스팅)에 기대게 되기 때문이다.
