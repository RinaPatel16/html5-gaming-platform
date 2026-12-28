# The website and the API in one free Render service (docs/DEPLOYMENT.md). The games are a separate static site.
FROM caddy:2 AS caddy

FROM node:22-slim
WORKDIR /app
RUN corepack enable
COPY . .
# Behind a proxy with its own CA, pass it as a build secret: --secret id=ca,src=/path/ca.crt (optional).
RUN --mount=type=secret,id=ca,required=false sh -c 'if [ -f /run/secrets/ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/ca; fi; pnpm install --frozen-lockfile'
# Render passes the service's settings as build arguments. Only public ones are declared here, so no secret enters the image.
ARG SITE_HOST GAMES_HOST BRAND_NAME=Joyloop
RUN test -n "$SITE_HOST" && test -n "$GAMES_HOST"
# The API answers on the website's own address, so sign-in cookies are first-party in every browser (Safari blocks others).
ENV NEXT_PUBLIC_SITE_URL=https://$SITE_HOST NEXT_PUBLIC_API_URL=https://$SITE_HOST NEXT_PUBLIC_GAMES_ORIGIN=https://$GAMES_HOST \
    NEXT_PUBLIC_BRAND_NAME=$BRAND_NAME API_INTERNAL_URL=http://127.0.0.1:4000 NEXT_TELEMETRY_DISABLED=1
# The games are built here too: the API reads their sizes and screenshots when it loads the games list.
RUN pnpm --filter @h5/games build && pnpm --filter @h5/web build && chown -R node:node apps/web/.next
COPY --from=caddy /usr/bin/caddy /usr/local/bin/caddy
ENV NODE_ENV=production
USER node
CMD ["bash", "infrastructure/render/start.sh"]
