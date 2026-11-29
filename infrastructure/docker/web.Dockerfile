FROM node:24-alpine AS build

WORKDIR /app

RUN corepack enable && corepack prepare pnpm@10.0.0 --activate

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json ./
COPY packages ./packages
COPY apps ./apps

RUN pnpm install --frozen-lockfile
RUN pnpm --filter @finflow/web build

FROM nginx:1.29-alpine

COPY --from=build /app/apps/web/dist /usr/share/nginx/html
COPY infrastructure/docker/web-nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 80
