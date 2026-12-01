# VisQuery API. Build from the repository root (it shares ../lib with the site):
#   docker compose build api        or        docker build -f server/Dockerfile .

FROM node:24-alpine AS build
WORKDIR /repo/server
COPY server/package.json server/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY lib /repo/lib
COPY plates/research-radar/protocol.ts /repo/plates/research-radar/protocol.ts
COPY public/radar/papers.json /repo/public/radar/papers.json
COPY server/tsconfig.json server/build.mjs ./
COPY server/src ./src
RUN npm run typecheck && npm run build

# Run stage: one bundled file and the fallback feed, no node_modules.
FROM node:24-alpine
ENV NODE_ENV=production PORT=8080
WORKDIR /app
COPY --from=build --chown=node:node /repo/server/dist ./
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/health >/dev/null || exit 1
CMD ["node", "--enable-source-maps", "server.mjs"]
