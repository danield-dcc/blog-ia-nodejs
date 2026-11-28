# syntax=docker/dockerfile:1

FROM node:24-bookworm-slim AS deps

WORKDIR /app

COPY package.json package-lock.json ./

RUN --mount=type=cache,target=/root/.npm \
    npm ci --omit=dev --ignore-scripts --no-audit --no-fund

FROM node:24-bookworm-slim AS runner

ENV NODE_ENV=production \
    API_PORT=8080 \
    API_HOST=0.0.0.0 \
    API_PROTOCOL=http

WORKDIR /app

COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package.json ./
COPY --chown=node:node src ./src
COPY --chown=node:node db ./db
COPY --chown=node:node .postgratorrc.js ./

USER node

EXPOSE 8080

CMD ["node", "src/index.ts"]
