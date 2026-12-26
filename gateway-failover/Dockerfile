FROM node:24-alpine

RUN apk add --no-cache iproute2 && corepack enable

WORKDIR /app
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --prod --frozen-lockfile
COPY src ./src

CMD ["node", "src/main.ts"]
