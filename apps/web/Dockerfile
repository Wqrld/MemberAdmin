# SPA image: static bundle served by unprivileged nginx. Build from the repo
# root (the web app imports packages/contracts as source):
#   docker build -f apps/web/Dockerfile --build-arg VITE_ROOT_DOMAIN=example.nl .

FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/contracts/package.json packages/contracts/
COPY packages/database/package.json packages/database/
COPY packages/core/package.json packages/core/
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
RUN npm ci --workspace @memberadmin/web --include-workspace-root
COPY packages/contracts packages/contracts
COPY apps/web apps/web

# Baked into the bundle: tenant slug is derived from <slug>.<VITE_ROOT_DOMAIN>.
ARG VITE_ROOT_DOMAIN
RUN test -n "$VITE_ROOT_DOMAIN" || (echo "VITE_ROOT_DOMAIN build arg is required" >&2; exit 1)
ENV VITE_ROOT_DOMAIN=$VITE_ROOT_DOMAIN
WORKDIR /app/apps/web
RUN npx tsc -b && npx vite build

# nginx-unprivileged: nginx on alpine, runs as uid 101, listens on 8080,
# renders /etc/nginx/templates/*.template with envsubst at start-up.
FROM nginxinc/nginx-unprivileged:1.27-alpine
COPY apps/web/nginx/default.conf.template /etc/nginx/templates/default.conf.template
COPY apps/web/nginx/snippets/ /etc/nginx/snippets/
COPY --from=build /app/apps/web/dist /usr/share/nginx/html

# Where /api and /provisioning are proxied to (the API service) and what nginx
# binds. Override at run time.
ENV API_UPSTREAM=http://api:3000 \
    LISTEN=8080
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD wget -q -O /dev/null http://127.0.0.1:${LISTEN}/healthz || exit 1
