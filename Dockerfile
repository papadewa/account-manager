# Build and production container for Account Manager (Render deployment)
FROM node:22-alpine AS node-base

# node-gyp otherwise downloads headers during better-sqlite3 installation.
# The official Node image already includes headers matching its runtime.
# Keep both forms for npm 10/bundled node-gyp and newer node-gyp releases.
ENV npm_config_nodedir=/usr/local \
    npm_package_config_node_gyp_nodedir=/usr/local
RUN test -f /usr/local/include/node/node.h \
    && test -f /usr/local/include/node/config.gypi

FROM node-base AS builder

WORKDIR /app

# Install build tools for native modules (better-sqlite3)
RUN apk add --no-cache python3 make g++

COPY package*.json ./
RUN npm ci

COPY . .

# Build the public web frontend SPA
RUN npm run public:build

# Production image
FROM node-base AS runner

WORKDIR /app

RUN apk add --no-cache python3 make g++

COPY package*.json ./
RUN npm ci

# Copy built frontend assets and server source
RUN node -e "const db = require('better-sqlite3')(':memory:'); if (db.prepare('SELECT 1 AS ok').get().ok !== 1) process.exit(1); db.close();"

COPY --from=builder /app/web/public/dist ./web/public/dist
COPY --from=builder /app/web/server ./web/server
COPY --from=builder /app/shared ./shared

ENV NODE_ENV=production
ENV PORT=10000
ENV HOST=0.0.0.0
EXPOSE 10000

CMD ["npm", "run", "server:start"]
