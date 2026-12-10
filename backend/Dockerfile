# Build context is the repository root (see docker-compose.yml) so shared/ is available.
FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --omit=dev
COPY backend/src ./src
# backend/src/compliance re-exports ../../../shared, which resolves to /shared from /app/src/compliance
COPY shared /shared
RUN mkdir -p uploads && chown -R node:node /app
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD wget -qO- http://localhost:4000/ready || exit 1
CMD ["sh", "-c", "node src/db/migrate.js && node src/server.js"]
