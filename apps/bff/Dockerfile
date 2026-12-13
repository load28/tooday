# syntax=docker/dockerfile:1
# BFF 이미지(T062). 빌드 컨텍스트는 저장소 루트다(워크스페이스 lockfile·공유 패키지가 필요하다).
#   docker build -f apps/bff/Dockerfile -t tooday-bff .
# Bun이 TypeScript 소스를 그대로 실행한다. 같은 이미지가 서버(`bun src/index.ts`)와
# 배포 전 마이그레이션 Job(`bun src/migrate.ts`)을 함께 맡는다.

FROM oven/bun:1.4.5@sha256:3aa040e5445efa09d75bb428a64ba50db13e2b3ac9b6b0c7f145615f62b2ee18 AS install
WORKDIR /app
# 워크스페이스 매니페스트만 먼저 복사해 의존성 레이어를 캐시한다
COPY package.json bun.lock ./
COPY apps/bff/package.json apps/bff/
COPY apps/web/package.json apps/web/
COPY apps/design-guide/package.json apps/design-guide/
COPY packages/shared/package.json packages/shared/
# 운영 의존성만, 라이프사이클 스크립트(lefthook 설치 등) 없이
RUN bun install --frozen-lockfile --production --ignore-scripts --filter '@tooday/bff'

FROM oven/bun:1.4.5-slim@sha256:b780593f3e10918cbdaec3d5a08d52224b9198069a65eb47812085c2ec007643 AS runtime
# RDS 인증서 묶음 — DATABASE_URL의 sslmode=verify-full이 RDS 서버 인증서를 검증한다(T069).
# RDS CA는 공개 신뢰 저장소에 없어 추가로 믿게 한다. 체크섬이 바뀌면(AWS가 묶음을 갱신하면) 빌드가 실패한다 —
# https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem 을 확인하고 값을 고친다.
ADD --chmod=644 --checksum=sha256:90a6f1a7978a1b1b096dca6c57511ca48d3b8cf052f8e704baf358f34ea2f21b \
    https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem /etc/ssl/certs/rds-global-bundle.pem
ENV NODE_ENV=production \
    NODE_EXTRA_CA_CERTS=/etc/ssl/certs/rds-global-bundle.pem
WORKDIR /app
COPY --from=install /app/node_modules ./node_modules
# Bun 워크스페이스는 패키지마다 node_modules(루트 저장소를 가리키는 링크)를 둔다 — 공유 패키지 것도 함께 옮긴다
COPY --from=install /app/apps/bff/node_modules ./apps/bff/node_modules
COPY --from=install /app/packages/shared/node_modules ./packages/shared/node_modules
COPY tsconfig.base.json package.json ./
COPY packages/shared/package.json packages/shared/tsconfig.json ./packages/shared/
COPY packages/shared/src ./packages/shared/src
COPY apps/bff/package.json apps/bff/tsconfig.json ./apps/bff/
COPY apps/bff/src ./apps/bff/src
WORKDIR /app/apps/bff
USER bun
EXPOSE 3002
# SIGTERM을 Bun 프로세스가 직접 받아 정상 종료한다(T056) — 셸을 거치지 않는 exec 형식
CMD ["bun", "src/index.ts"]
