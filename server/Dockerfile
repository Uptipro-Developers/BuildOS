FROM node:20-alpine AS builder

WORKDIR /app

# Railway build context root is server/
COPY package*.json ./
COPY nest-cli.json ./
COPY tsconfig*.json ./

RUN npm ci

COPY prisma ./prisma/
RUN npx prisma generate

COPY src ./src/
RUN npm run build

# ─── Production image ───────────────────────────────────────────────────────────
FROM node:20-alpine

RUN apk add --no-cache openssl openssl-dev

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder /app/node_modules/@prisma ./node_modules/@prisma
COPY --from=builder /app/prisma ./prisma/
# Operational one-off commands (platform-admin bootstrap, maintenance scripts)
# must exist in the runtime image as well as in the source/build context.
COPY scripts ./scripts/

ENV NODE_ENV=production

EXPOSE 8080

CMD ["node", "dist/main"]
