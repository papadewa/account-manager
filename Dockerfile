# Build and production container for Account Manager (Render deployment)
FROM node:22-alpine AS builder

WORKDIR /app

# Install build tools for native modules (better-sqlite3)
RUN apk add --no-cache python3 make g++

COPY package*.json ./
RUN npm ci

COPY . .

# Build the public web frontend SPA
RUN npm run public:build

# Production image
FROM node:22-alpine AS runner

WORKDIR /app

RUN apk add --no-cache python3 make g++

COPY package*.json ./
RUN npm ci

# Copy built frontend assets and server source
COPY --from=builder /app/web/public/dist ./web/public/dist
COPY --from=builder /app/web/server ./web/server
COPY --from=builder /app/shared ./shared
COPY --from=builder /app/tsconfig.json ./tsconfig.json

ENV NODE_ENV=production
ENV PORT=10000
EXPOSE 10000

CMD ["npm", "run", "server:start"]
