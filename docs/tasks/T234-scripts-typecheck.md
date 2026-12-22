# T234 — `bun run typecheck`가 scripts 아래의 TypeScript도 BFF와 같은 규칙으로 검사한다

- 상태: 진행중 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-22
- 완료: -

## 배경

배포 설정을 지키는 CI 검사는 `scripts/` 아래 TypeScript로 쓰여 있다. main 9b80d44의 `bun run typecheck`는 `turbo run typecheck`이고, turbo는 `package.json`의 워크스페이스(`apps/*`, `packages/*`)만 본다.
`scripts/`에는 `tsconfig.json`도 없다. Bun은 타입을 확인하지 않고 실행하므로([Bun 문서](https://bun.com/docs/runtime/typescript)), 검사 스크립트의 타입 오류는 어디에서도 드러나지 않는다.
78회차 아키텍처 설계가 이 태스크를 정했다. 같은 회차의 T235(차트 appVersion과 이미지 태그 맞춤)와 동시에 진행하고 T234가 먼저 머지된다.

## 작업 내용

목적 하나: `bun run typecheck`가 `scripts/` 아래의 모든 TypeScript를 BFF와 같은 규칙으로 검사하고, 그 범위가 줄면 CI가 실패한다.
