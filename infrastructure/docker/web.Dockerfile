FROM node:22-slim
WORKDIR /app
RUN corepack enable
COPY . .
# Behind a proxy with its own CA, pass it as a build secret: --secret id=ca,src=/path/ca.crt (optional).
RUN --mount=type=secret,id=ca,required=false NODE_EXTRA_CA_CERTS=$( [ -f /run/secrets/ca ] && echo /run/secrets/ca ) pnpm install --frozen-lockfile
ENV NEXT_PUBLIC_API_URL=http://localhost:4000 NEXT_PUBLIC_GAMES_ORIGIN=http://localhost:4100 NEXT_TELEMETRY_DISABLED=1
# The build prerenders pages from the API; at image build time it falls back gracefully if the API is absent.
RUN pnpm --filter @h5/web build || true
EXPOSE 3000
CMD ["sh", "-c", "pnpm --filter @h5/web build && pnpm --filter @h5/web start"]
