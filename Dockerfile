FROM node:22-slim AS base
WORKDIR /app

# Install native build dependencies for better-sqlite3 and sharp runtime
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    make \
    g++ \
    && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json* ./
RUN npm install

COPY . .
RUN npm run build

FROM node:22-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000

COPY --from=base /app/package.json ./package.json
COPY --from=base /app/node_modules ./node_modules
COPY --from=base /app/dist ./dist
COPY --from=base /app/server.ts ./server.ts
COPY --from=base /app/server ./server
COPY --from=base /app/lib ./lib
COPY --from=base /app/src/lib ./src/lib
COPY --from=base /app/src/assets ./src/assets
COPY --from=base /app/tsconfig.json ./tsconfig.json

RUN mkdir -p /app/data /app/storage/private /app/storage/public \
    && chown -R node:node /app/data /app/storage

USER node
EXPOSE 3000

CMD ["npm", "start"]
