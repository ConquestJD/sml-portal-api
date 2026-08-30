FROM node:22-bookworm-slim

WORKDIR /app

RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates python3 make g++ \
  && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json prisma.config.ts ./
COPY prisma ./prisma

ENV NPM_CONFIG_PRODUCTION=false
ENV NODE_ENV=development

RUN npm ci

COPY . .

RUN npx prisma generate && npx nest build \
  && (test -f dist/main.js || test -f dist/src/main.js)

ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000

CMD ["node", "scripts/start-prod.cjs"]
