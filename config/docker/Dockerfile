# syntax=docker/dockerfile:1.7
FROM node:24.14.1-bookworm-slim AS app-build
WORKDIR /workspace
RUN corepack enable && corepack prepare pnpm@11.0.8 --activate
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm --filter @jarvis/desktop build
RUN pnpm --filter @jarvis/desktop deploy --prod --legacy /opt/pi-manju

FROM node:24.14.1-bookworm-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends chromium ffmpeg fonts-noto-cjk && rm -rf /var/lib/apt/lists/*
ENV JARVIS_MOTION_CHROMIUM_EXECUTABLE=/usr/bin/chromium \
    JARVIS_MOTION_FFMPEG_EXECUTABLE=/usr/bin/ffmpeg \
    NODE_ENV=production \
    JARVIS_DESKTOP_ROOT=/opt/pi-manju \
    JARVIS_DATA_DIR=/data/pi-manju \
    JARVIS_LOG_DIR=/logs \
    JARVIS_SECRET_KEY_FILE=/run/secrets/master.key \
    JARVIS_PI_WORKSPACE_ROOT= \
    HOST=0.0.0.0 \
    PUBLIC_HOST=127.0.0.1 \
    PORT=60219 \
    HOME=/data/pi-manju/home
WORKDIR /opt/pi-manju
COPY --from=app-build --chown=node:node /opt/pi-manju ./
USER node
EXPOSE 60219
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:60219/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "scripts/start-web.mjs", "--strict-port"]
