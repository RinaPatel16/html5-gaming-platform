FROM node:22-slim
WORKDIR /app
RUN corepack enable
COPY . .
# Behind a proxy with its own CA, pass it as a build secret: --secret id=ca,src=/path/ca.crt (optional).
RUN --mount=type=secret,id=ca,required=false NODE_EXTRA_CA_CERTS=$( [ -f /run/secrets/ca ] && echo /run/secrets/ca ) sh -c 'pnpm install --frozen-lockfile && pnpm --filter @h5/games build'
ENV NODE_ENV=development
EXPOSE 4000 4100
CMD ["pnpm", "--filter", "@h5/api", "start"]
