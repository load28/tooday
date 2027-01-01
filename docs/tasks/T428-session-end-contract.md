# T428 — 웹이 로그아웃을 앱에 알리는 `session.end`를 계약에 더한다

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2027-01-02
- 완료: 2027-01-02

## 배경

설계는 "웹이 로그아웃을 선언하지 않는다. 웹이 `session.renew`를 부르고 `signed-out`을 받는다"였다(`docs/native-bridge-design.md` 5절 흐름).
그런데 `auth.logout`은 낸 토큰의 세션을 찾지 못해도 성공한다(`apps/bff/src/modules/auth/router.ts`의 `logout`). 웹 세션이 먼저
끝난 상태에서 로그아웃하면 앱 세션은 살아 있고, 다음 `session.renew`가 웹 세션을 되살린다(1회차 설계 대조).
2회차에 코디네이터가 로그아웃을 앱에 알리는 요청을 따로 두기로 정했다. 이벤트가 아니라 메서드다. 능력(`capabilities`)은 메서드
이름에서 나오므로 옛 앱이 모르면 웹이 알 수 있고, 웹은 앱의 폐기가 끝난 뒤에 화면을 옮겨야 해서 답이 필요하다(T417 대조).

## 작업 내용

- `packages/shared/src/native-bridge.ts`: `session.end` — params 없음, result `{ status: 'ended' }`.
- `native-bridge.examples.json`: 요청과 답 예시, `initialize` 답의 능력 목록에 `session.end`.
- 웹 `NATIVE_TIMEOUTS_MS`: `session.end`는 창을 띄우지 않으므로 기본 5초(설계 2절).
- 설계 문서 5절 흐름 표, "웹이 로그아웃을 선언하지 않는다" 문장, 6절 표를 고친다.
- 처리기는 만들지 않는다. iOS·Android 처리기는 계정 클라이언트 뒤(i5, a6), 웹에서 부르는 곳은 w3에서 더한다.
  iOS 예시 테스트는 메서드 목록을 고정하지 않아 `session.end`에 -32601로 답해도 통과한다.

| 기각한 대안 | 까닭 |
| --- | --- |
| 이벤트(`session.ended`)로 알리기 | 옛 앱이 소리 없이 무시해도 웹이 모른다. 폐기가 끝났는지도 알 수 없다 |
| 웹이 `session.renew`로 `signed-out`을 받기 | 웹 세션이 먼저 끝났으면 앱 세션이 살아 있어 `renewed`가 온다 |
| 답에 `signed-out`을 재사용 | 뜻이 다르다. `session.renew`의 `signed-out`은 "앱 세션도 없다"이고, 여기는 "앱이 끝냈다"다 |

보안: XSS가 `session.end`를 거짓으로 부르면 앱이 로그아웃된다. 잃는 것은 가용성이다. XSS는 지금도 웹 쿠키로 `auth.logout`을
불러 T416의 연쇄 폐기로 두 세션을 끝낼 수 있어 새로 열리는 길은 없다.

## 완료 기준

- [x] shared 테스트(예시와 계약의 빠짐 검사 포함), 웹 브리지 테스트, typecheck, biome 통과
- [x] 변이가 잡힌다: result에 `'kept'`를 더함(shared 1 fail), 웹 시간 제한을 15초로(웹 1 fail), 시간 제한 줄을 지움(typecheck)

## 대화 기록

> **사용자**(2027-01-01): 최종적으로 네이티브 앱을 연동을 모두 마무리 하도록 회차를 더 진행해서 네이티브 앱 연동까지 진행해라
>
> **사용자**(2027-01-02): 그리고 지금 지침 개선했으니깐 개선 다 끝나면 그 기준으로 다시 네이티브 앱연동을 모든 단계를 수행해서 마무리하자. 2회차까지만 진행하라고 하는것을 철회하고 계속 진행하자. 네이티브 앱 연동이 다 될때까지

## 작업 로그

- 2027-01-02: 계약, 예시, 웹 시간 제한, 설계 문서를 고쳤다. 로컬: `bun test packages/shared` 128개, 웹
  `src/app/native-bridge` 58개, `bun run typecheck`, biome 통과. 변이 셋 확인.
- 2027-01-02: 리뷰(#issuecomment-8285577874) 제안 반영. S1 5초 안에 답하는 순서(토큰을 먼저 지우고 폐기는 기다리지 않음, 웹은
  시간 초과에도 로그아웃 화면), S2 `session.renew`와 `session.end`는 함께 알린다, S3 폐기가 앱 세션에 닿지 않는 까닭 문장,
  S4 `session.end`의 빈 params 시험. main(T427)을 받고 인덱스를 번호순으로 풀었다. `bun test packages/shared` 129개 통과.
