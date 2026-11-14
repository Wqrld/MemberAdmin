# Shared image for the API and the workers: same code, different entrypoint.
# Which one a container becomes is decided by the K8s deployment's command,
# which keeps the two in lockstep and halves the build time.

FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/contracts/package.json packages/contracts/
COPY packages/database/package.json packages/database/
COPY packages/core/package.json packages/core/
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
RUN npm ci

FROM deps AS build
COPY . .
# The Prisma client is generated code; it must exist before tsc runs.
# Prisma needs openssl at generate time too (engine detection on alpine).
RUN apk add --no-cache openssl \
    && npx prisma generate --schema packages/database/prisma/schema.prisma \
    && npx tsc --noEmit \
    && npm run build --workspace @memberadmin/api \
    && npm run build --workspace @memberadmin/worker

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
# openssl: the Prisma query engine links against libssl (not in node:alpine).
RUN apk add --no-cache tini openssl && addgroup -S app && adduser -S app -G app \
    && mkdir -p /data/storage && chown app:app /data/storage

COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/apps/api/dist ./apps/api/dist
COPY --from=build /app/apps/worker/dist ./apps/worker/dist
# The apps are single esbuild bundles (scripts/bundle.mjs) that include the workspace
# packages; only the generated Prisma client (created in the build stage) is added to node_modules.
COPY --from=build /app/node_modules/.prisma ./node_modules/.prisma
COPY package.json ./

USER app
ENV HOST=0.0.0.0
EXPOSE 3000

# tini reaps zombies and, more importantly here, forwards SIGTERM so the
# graceful shutdown in each entrypoint actually runs during a rollout.
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "--enable-source-maps", "apps/api/dist/index.js"]
