# T239 — 앱 컨테이너 로그를 CloudWatch Logs에 모은다

- 상태: 진행중 <!-- 대기 | 진행중 | 완료 -->
- 생성: 2026-12-22
- 완료: -

## 배경

BFF·웹·마이그레이션 컨테이너의 로그는 노드의 파일(`/var/log/pods`)에만 있다. Pod가 지워지거나 노드가 사라지면 로그도 함께 없어진다.
침해 대응 런북 4절은 `bff.log`를 조회하라고 적지만 그 파일을 어디에서 얻는지, 지난 로그가 남아 있는지는 정해져 있지 않다.
81회차 아키텍처 설계가 이 태스크를 정했다(아키텍처 노트 `.task-notes/cmsg_01XfLSSnCN2beYXJeMJZBGRERRnQshcdF7a6SV9oVHLKjC/working-notes.md`).
