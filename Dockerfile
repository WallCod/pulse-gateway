# Stage 1: Build gateway & dashboard
FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json tsconfig.base.json ./
COPY packages/gateway/package.json packages/gateway/
COPY packages/dashboard/package.json packages/dashboard/

RUN npm install

COPY packages/gateway packages/gateway
COPY packages/dashboard packages/dashboard

RUN npm run build

# Stage 2: Minimal production runtime (non-root)
FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=4000

COPY package.json ./
COPY packages/gateway/package.json packages/gateway/
RUN npm install --omit=dev -w packages/gateway

COPY --from=builder /app/packages/gateway/dist packages/gateway/dist
COPY --from=builder /app/packages/dashboard/dist packages/dashboard/dist

USER node
EXPOSE 4000

HEALTHCHECK --interval=15s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- http://localhost:4000/health || exit 1

CMD ["node", "packages/gateway/dist/index.js"]
