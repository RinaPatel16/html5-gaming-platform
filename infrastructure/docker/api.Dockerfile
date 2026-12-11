FROM node:22-slim
WORKDIR /app
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile && pnpm --filter @h5/games build
ENV NODE_ENV=development
EXPOSE 4000 4100
CMD ["pnpm", "--filter", "@h5/api", "start"]
