# Stage 1: Build the React Admin Dashboard so the API serves it at `/`
FROM node:22-alpine AS dashboard-build
WORKDIR /app

COPY packages/shared ./packages/shared
COPY apps/dashboard/package*.json ./apps/dashboard/
WORKDIR /app/apps/dashboard
RUN if [ -f package-lock.json ]; then npm ci --no-audit --no-fund; else npm install --no-audit --no-fund; fi

COPY apps/dashboard ./
RUN npm run build

# Stage 2: Production API + built Dashboard
FROM node:22-alpine
WORKDIR /app

COPY packages/shared ./packages/shared
COPY server/package*.json ./server/
WORKDIR /app/server
RUN if [ -f package-lock.json ]; then npm ci --no-audit --no-fund; else npm install --no-audit --no-fund; fi

COPY server/tsconfig.json ./
COPY server/src ./src
COPY --from=dashboard-build /app/apps/dashboard/dist /app/apps/dashboard/dist

RUN mkdir -p /app/storage/uploads /app/storage/backups

EXPOSE 4000
# Runs idempotent migrations + default admin/catalog bootstrap before starting the server
CMD ["sh", "-c", "npm run bootstrap && npm start"]
