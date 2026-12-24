# Build context is the repository root:
#   docker build -f deploy/selfhost/gateway/Dockerfile .
FROM node:24.22.3-bookworm-slim

ENV NODE_ENV=production
WORKDIR /app

ARG NPM_REGISTRY=https://registry.npmjs.org
COPY deploy/selfhost/gateway/package.json ./package.json
RUN npm config set registry "$NPM_REGISTRY" \
  && npm install --omit=dev --no-audit --no-fund \
  && rm -rf /root/.npm

COPY src/server/selfhost/pg-gateway.mjs ./src/server/selfhost/pg-gateway.mjs
COPY src/server/selfhost/pg-gateway-server.mjs ./src/server/selfhost/pg-gateway-server.mjs

USER node
EXPOSE 8080
CMD ["node", "src/server/selfhost/pg-gateway-server.mjs"]
