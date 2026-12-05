# --- build ---
FROM node:22-bookworm-slim AS build
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
COPY apps/server/package*.json apps/server/
COPY apps/web/package*.json apps/web/
RUN npm --prefix apps/server ci && npm --prefix apps/web ci
COPY apps/server apps/server
COPY apps/web apps/web
RUN npm --prefix apps/web run build && npm --prefix apps/server run build && npm --prefix apps/server prune --omit=dev

# --- run ---
FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production WEB_DIST=/app/web/dist STORAGE_DIR=/data/storage SQLITE_PATH=/data/inbox.sqlite
COPY --from=build /app/apps/server/node_modules server/node_modules
COPY --from=build /app/apps/server/dist server/dist
COPY --from=build /app/apps/server/package.json server/
COPY --from=build /app/apps/web/dist web/dist
VOLUME /data
EXPOSE 3000
CMD ["node", "server/dist/main.js"]
