# SPIKE ONLY: container for the temporary visitor-h5-poc test service.
# Deploys a self-contained PoC with ephemeral SQLite synthetic data.
FROM node:24.22.3-bookworm-slim

# startLocalMerchantServer refuses NODE_ENV=production by design.
ENV NODE_ENV=development \
    PORT=8080 \
    VISITOR_H5_CLOUD=1 \
    VISITOR_H5_HOST=0.0.0.0 \
    VISITOR_H5_SLUG=4U8L2mBtvUci \
    VISITOR_H5_DATA_DIR=/app/.tmp/visitor-h5-poc
WORKDIR /app

COPY --chown=node:node src/ ./src/
COPY --chown=node:node tests/ ./tests/

# The node user must be able to create the ephemeral SQLite directory.
RUN mkdir -p /app/.tmp/visitor-h5-poc && chown -R node:node /app/.tmp

USER node
EXPOSE 8080
STOPSIGNAL SIGTERM

# offline-network.mjs blocks every non-loopback outbound socket (no PG, no WeCom).
CMD ["node", "--import", "./tests/support/offline-network.mjs", "tests/evidence/visitor-h5-poc/serve.mjs"]
