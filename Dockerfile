FROM node:22-bookworm-slim AS base
WORKDIR /app
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

# Compila con las dependencias de desarrollo y después las quita.
FROM base AS build
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++
COPY package.json package-lock.json prisma.config.ts ./
COPY prisma ./prisma
RUN npm ci --include=dev
COPY . .
RUN npx prisma generate && npx nest build \
  && (test -f dist/main.js || test -f dist/src/main.js)
RUN npm prune --omit=dev --ignore-scripts && npx prisma generate

# Imagen final: sin compiladores ni dependencias de desarrollo, y con un usuario sin privilegios.
FROM base
ENV NODE_ENV=production
ENV PORT=3000
COPY --from=build --chown=node:node /app/package.json /app/prisma.config.ts ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/prisma ./prisma
COPY --from=build --chown=node:node /app/scripts ./scripts
COPY --from=build --chown=node:node /app/dist ./dist
USER node
EXPOSE 3000

CMD ["node", "scripts/start-prod.cjs"]
