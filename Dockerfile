# syntax=docker/dockerfile:1
#
# One file, four images (ZION-124):
#
#   docker build --target api     -t zion-api .
#   docker build --target gateway -t zion-mcp-gateway .
#   docker build --target worker  -t zion-worker .
#   docker build --target web     -t zion-web \
#     --build-arg NEXT_PUBLIC_SUPABASE_URL=… --build-arg NEXT_PUBLIC_SUPABASE_ANON_KEY=… \
#     --build-arg NEXT_PUBLIC_SITE_URL=… .
#
# The three services run TypeScript source with tsx (D-004), so they share one layer and differ
# only in the command. Nothing secret is built in: every secret arrives as an environment variable
# when the container starts (docs/LAUNCH_RUNBOOK.md, environment matrix). The NEXT_PUBLIC_ values
# are public by design and are compiled into the web bundle, so the web image is per environment.

ARG NODE_VERSION=26.13.1

FROM node:${NODE_VERSION}-slim AS base
ENV PNPM_HOME=/pnpm \
    PATH=/pnpm:$PATH \
    CI=true \
    NEXT_TELEMETRY_DISABLED=1
RUN npm install --global pnpm@12.29.0 && npm cache clean --force
WORKDIR /app

# The package store lives in a build-cache mount, so downloads are reused between builds and never
# become an image layer. Each image installs only what its own apps depend on.
FROM base AS source
COPY . .

# ───────────── API, MCP gateway, worker ─────────────
# Production dependencies only: tsx is one of them, test and lint tooling is not.
FROM source AS service
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --prod --store-dir /pnpm/store \
      --filter "@zion/api..." --filter "@zion/mcp-gateway..." --filter "@zion/worker..."
ENV NODE_ENV=production
# The node user owns nothing in /app: the source is read-only to the process. That is also why
# each image starts its program directly and not through pnpm, which writes to node_modules.
USER node

FROM service AS api
ENV API_HOST=0.0.0.0 API_PORT=4000
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.API_PORT||4000)+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
WORKDIR /app/apps/api
CMD ["./node_modules/.bin/tsx", "src/index.ts"]

FROM service AS gateway
ENV MCP_GATEWAY_HOST=0.0.0.0 MCP_GATEWAY_PORT=4100
EXPOSE 4100
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.MCP_GATEWAY_PORT||4100)+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
WORKDIR /app/apps/mcp-gateway
CMD ["./node_modules/.bin/tsx", "src/index.ts"]

FROM service AS worker
ENV WORKER_HEALTH_HOST=0.0.0.0 WORKER_HEALTH_PORT=4200
EXPOSE 4200
HEALTHCHECK --interval=15s --timeout=3s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.WORKER_HEALTH_PORT||4200)+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
WORKDIR /app/apps/worker
CMD ["./node_modules/.bin/tsx", "src/index.ts"]

# ───────────── Web ─────────────
FROM source AS web-build
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --store-dir /pnpm/store --filter "@zion/web..."
ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_SUPABASE_ANON_KEY
ARG NEXT_PUBLIC_SITE_URL
ENV NODE_ENV=production \
    NEXT_PUBLIC_SUPABASE_URL=$NEXT_PUBLIC_SUPABASE_URL \
    NEXT_PUBLIC_SUPABASE_ANON_KEY=$NEXT_PUBLIC_SUPABASE_ANON_KEY \
    NEXT_PUBLIC_SITE_URL=$NEXT_PUBLIC_SITE_URL
RUN pnpm --filter @zion/web build

FROM web-build AS web
ENV HOSTNAME=0.0.0.0 PORT=3000
EXPOSE 3000
USER node
HEALTHCHECK --interval=15s --timeout=3s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
WORKDIR /app/apps/web
CMD ["./node_modules/.bin/next", "start"]
