# Production images for the one-server setup (docs/DEPLOYMENT.md). Targets: api (API + games site) and web.
# Built on the server itself, because the site addresses are compiled into the web app.
FROM node:22-slim AS source
WORKDIR /app
RUN corepack enable
COPY . .
# Behind a proxy with its own CA, pass it as a build secret: --secret id=ca,src=/path/ca.crt (optional).
RUN --mount=type=secret,id=ca,required=false sh -c 'if [ -f /run/secrets/ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/ca; fi; pnpm install --frozen-lockfile'

FROM source AS api
RUN pnpm --filter @h5/games build
# Uploads live on volumes; creating the folders here gives new volumes the right owner.
RUN mkdir -p /data/media /data/builds && chown -R node:node /data
ENV NODE_ENV=production MEDIA_DIR=/data/media BUILDS_DIR=/data/builds
WORKDIR /app/apps/api
USER node
EXPOSE 4000 4100
CMD ["node", "--import", "tsx", "src/server.ts"]

FROM source AS web
ARG NEXT_PUBLIC_SITE_URL NEXT_PUBLIC_API_URL NEXT_PUBLIC_GAMES_ORIGIN NEXT_PUBLIC_BRAND_NAME=Joyloop
# API_INTERNAL_URL is needed at build time too: Next.js writes the rewrite target into the build.
ENV NEXT_PUBLIC_SITE_URL=$NEXT_PUBLIC_SITE_URL NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL \
    NEXT_PUBLIC_GAMES_ORIGIN=$NEXT_PUBLIC_GAMES_ORIGIN NEXT_PUBLIC_BRAND_NAME=$NEXT_PUBLIC_BRAND_NAME \
    API_INTERNAL_URL=http://api:4000 NEXT_TELEMETRY_DISABLED=1
RUN pnpm --filter @h5/web build && chown -R node:node apps/web/.next
ENV NODE_ENV=production
WORKDIR /app/apps/web
USER node
EXPOSE 3000
CMD ["node", "node_modules/next/dist/bin/next", "start", "-p", "3000"]
