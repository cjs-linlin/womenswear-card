# Official Node image tag verified in docker-library/official-images/library/node.
# The local Node verification uses 24.19.0; image build/run has not been executed.
FROM node:24.22.3-bookworm-slim

ENV NODE_ENV=production PORT=8080
WORKDIR /app

# .dockerignore permits runtime modules and explicitly listed admin assets only.
COPY --chown=node:node src/server/ ./src/server/
COPY --chown=node:node src/admin-web/ ./src/admin-web/
COPY --chown=node:node src/mobile-web/ ./src/mobile-web/
COPY --chown=node:node src/visitor-web/ ./src/visitor-web/
COPY --chown=node:node src/miniprogram/lib/media-policy.js ./src/miniprogram/lib/media-policy.js
COPY --chown=node:node project.config.json ./project.config.json

USER node
EXPOSE 8080
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "--input-type=module", "-e", "import { request } from 'node:http'; try { const pending = request({ hostname: '127.0.0.1', port: Number(process.env.PORT || '8080'), path: '/readyz', headers: { Host: new URL(process.env.ADMIN_PUBLIC_ORIGIN).host }, signal: AbortSignal.timeout(4000) }, response => { response.resume(); response.on('end', () => process.exit(response.statusCode === 200 ? 0 : 1)); }); pending.on('error', () => process.exit(1)); pending.end(); } catch { process.exit(1); }"]

CMD ["node", "src/server/production-server.mjs"]
