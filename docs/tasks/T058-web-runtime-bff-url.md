# T058 — 웹의 BFF 주소를 실행 시 설정으로 (공개·내부 주소 분리)

- 상태: 완료 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-05
- 완료: 2026-12-05

## 배경

여러 BFF·웹 Pod를 AWS EKS에 Argo CD로 롤링 배포하는 것을 전제로 한다(ALB, RDS PostgreSQL, ElastiCache Redis, HPA).

- `apps/web/src/app/trpc.ts:6`, `apps/web/src/start.ts:7` — `import.meta.env.VITE_BFF_URL`은 빌드 때 번들에 박힌다.
  같은 이미지를 개발→스테이징→운영으로 승격할 수 없다(GitOps에서는 환경마다 이미지가 달라진다).
- SSR Pod도 브라우저용 공개 주소로 BFF를 부른다. 클러스터 안에서는 내부 서비스 주소(`http://bff.<ns>.svc`)가 맞다 —
  외부 ALB를 왕복하지 않고, 공개 주소의 레이트 리밋·WAF를 SSR 트래픽이 소모하지 않는다.
- SSR→BFF 요청은 쿠키만 전달한다(`trpc.ts:15-21`). 요청 ID가 없어 로그를 이어 볼 수 없다.

## 작업 내용

- 서버는 실행 시 환경 변수 `BFF_PUBLIC_URL`(브라우저용)과 `BFF_INTERNAL_URL`(SSR용, 없으면 공개 주소)을 읽는다.
- 브라우저는 SSR이 문서에 심은 설정에서 공개 주소를 읽는다. CSP nonce를 붙인 인라인 스크립트로 넣는다.
- 개발은 `VITE_BFF_URL`이 있으면 계속 쓴다(호환). 둘 다 없으면 `http://localhost:3002`.
- SSR→BFF 요청에 `X-Request-Id`·`X-Amzn-Trace-Id`를 실어 보낸다.
- SSR→BFF 요청에 웹이 받은 `X-Forwarded-For`를 그대로 넘긴다. 맨 오른쪽 값은 로드밸런서가 붙인 실제 클라이언트 IP라
  BFF(신뢰 홉 1)가 SSR 요청도 사용자 IP로 레이트 리밋한다. 넘기지 않으면 모든 익명 SSR 요청이 웹 Pod IP 하나로 묶여
  익명 한도(분당 300)를 나눠 쓴다(작업 중 발견). 내부 주소는 클러스터 안에서만 닿으므로 위조 경로가 아니다(NetworkPolicy, T062).

## 완료 기준

- [x] 같은 빌드 산출물이 환경 변수만으로 다른 BFF를 가리킨다
- [x] SSR은 내부 주소, 브라우저는 공개 주소를 쓴다
- [x] CSP connect-src가 공개 주소를 따른다
- [x] web test·typecheck 통과

## 대화 기록

> **사용자**: 지금 서버가 여러곳에 아르고 cd를 이용해서 aws에 pod?형태로 배포한다는것을 가정하고 개선해야하는 부분들을 찾아봐
>
> **Claude**: 여러 Pod로 띄울 때 필요한 핵심 로직은 이미 상당 부분 들어 있습니다. 부족한 것은 **배포와 운영에 필요한 부분**입니다. [중략]
>
> **사용자**: 지금까지 나온내용도 각자 태스크로 만들어주고 코드적으로도 더 검토해서 분산환경에 문제가 될 수 있는 부분들을 모두 개선하거나 문제를 수정하자

## 작업 로그

- 2026-12-05: 태스크 생성.
- 2026-12-05: `app/runtime-config.ts`(공개·내부 주소, head 인라인 설정 스크립트), `bffUrl`·CSP가 실행 시 설정을 읽게 변경,
  SSR 헤더 전달 확장. 검증: web typecheck, web test 130 pass, `vite build` 성공. 빌드 산출물을
  `BFF_PUBLIC_URL=https://api.example.test BFF_INTERNAL_URL=http://127.0.0.1:3999`로 실행 →
  문서에 `window.__TOODAY_CONFIG__={"bffUrl":"https://api.example.test"}`, CSP `connect-src 'self' https://api.example.test`,
  BFF(3999)를 함께 띄우면 `/login` 200이고 BFF 로그에 SSR의 `auth.getCurrentUser` 요청이 찍힘.
  발견: 빌드 산출물을 Bun으로 실행하면 react-dom 서버 번들 파싱 오류(`Cannot find scope for the label 'a'`)로 500 — Node로 실행한다(T062 이미지에 반영).
