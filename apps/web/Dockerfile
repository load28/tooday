# syntax=docker/dockerfile:1
# 웹(SSR) 이미지(T062). 빌드 컨텍스트는 저장소 루트다.
#   docker build -f apps/web/Dockerfile -t tooday-web .
# BFF 주소는 빌드가 아니라 실행 시 환경 변수(BFF_PUBLIC_URL·BFF_INTERNAL_URL)로 정한다(T058) —
# 같은 이미지를 환경마다 쓴다. 빌드 산출물은 Node로 실행한다(Bun은 react-dom 서버 번들 파싱에 실패한다, T058).
FROM oven/bun:1.4.5@sha256:3aa040e5445efa09d75bb428a64ba50db13e2b3ac9b6b0c7f145615f62b2ee18 AS build
WORKDIR /app
COPY package.json bun.lock ./
COPY apps/bff/package.json apps/bff/
COPY apps/web/package.json apps/web/
COPY apps/design-guide/package.json apps/design-guide/
COPY packages/shared/package.json packages/shared/
RUN bun install --frozen-lockfile --ignore-scripts
COPY tsconfig.base.json ./
COPY packages/shared ./packages/shared
# 웹은 BFF 라우터 타입(AppRouter)만 import한다 — 타입 해석용 소스
COPY apps/bff/package.json apps/bff/tsconfig.json ./apps/bff/
COPY apps/bff/src ./apps/bff/src
COPY apps/web ./apps/web
WORKDIR /app/apps/web
# Bun 이미지 안에서 빌드하면 Nitro가 실행 환경을 Bun으로 감지한다 — Node 서버 산출물로 고정한다
ENV NITRO_PRESET=node-server
RUN bun run build

FROM node:24.24.0-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS runtime
ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0
WORKDIR /app
# Nitro 산출물은 서버 의존성을 함께 번들한다 — node_modules가 필요 없다
COPY --from=build --chown=node:node /app/apps/web/.output ./.output
USER node
EXPOSE 3000
CMD ["node", ".output/server/index.mjs"]
