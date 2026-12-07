# syntax=docker/dockerfile:1
# Holler server. Bun runs the TypeScript directly, so there is no build step:
# install production dependencies, copy the source, run as a non-root user.

FROM oven/bun:1.3-slim AS deps
WORKDIR /app
# Every workspace's manifest is needed for a frozen install.
COPY package.json bun.lock ./
COPY apps/server/package.json apps/server/
COPY packages/schema/package.json packages/schema/
COPY packages/sdk/package.json packages/sdk/
COPY examples/finance-app/package.json examples/finance-app/
RUN bun install --frozen-lockfile --production --filter @holler/server

FROM oven/bun:1.3-slim
WORKDIR /app
ENV NODE_ENV=production PORT=3000
# Bun's isolated installs give each workspace its own node_modules of symlinks
# into a shared store, so take the whole installed tree.
COPY --from=deps /app ./
COPY packages/schema ./packages/schema
COPY apps/server/package.json apps/server/tsconfig.json ./apps/server/
COPY apps/server/src ./apps/server/src
COPY apps/server/drizzle ./apps/server/drizzle

USER bun
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD bun -e "fetch('http://127.0.0.1:' + (process.env.PORT ?? 3000) + '/healthz').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
CMD ["bun", "apps/server/src/main.ts"]
