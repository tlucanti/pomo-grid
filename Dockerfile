FROM node:24-bookworm-slim

WORKDIR /app
COPY account-state.mjs app.js calendar.mjs index.html LICENSE model.mjs package.json server.mjs styles.css task-state.mjs task-workspace.mjs tasks.mjs ./
COPY vendor/ ./vendor/
COPY scripts/healthcheck.mjs ./scripts/healthcheck.mjs
RUN node --run check && install -d -o node -g node -m 0700 /data

ENV POMO_DB=/data/pomo.sqlite
USER node
CMD ["node", "server.mjs"]
