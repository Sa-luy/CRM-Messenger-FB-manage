# FR-9.4 — Zalo cá nhân bridge (zca-js). Internal only: no published port, reached as http://zalo:3100 by the server.
FROM node:22-bookworm-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY src src
ENV NODE_ENV=production ZALO_DATA_DIR=/data/zalo
VOLUME /data
CMD ["node", "src/index.mjs"]
