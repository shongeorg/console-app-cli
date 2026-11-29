FROM node:24-alpine

WORKDIR /app

RUN corepack enable && corepack prepare pnpm@10.0.0 --activate

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json ./
COPY packages ./packages
COPY apps ./apps

RUN pnpm install --frozen-lockfile

ENV NODE_ENV=production

EXPOSE 3000

CMD ["sh", "-c", "pnpm --filter \"$SERVICE\" start"]
