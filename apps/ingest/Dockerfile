FROM node:24-alpine AS base
WORKDIR /workspace
COPY package.json package-lock.json ./
COPY tsconfig.base.json ./
COPY packages/contracts/package.json ./packages/contracts/package.json
COPY apps/ingest/package.json ./apps/ingest/package.json
COPY apps/api/package.json ./apps/api/package.json

FROM base AS development
RUN npm ci
COPY . .
USER node
CMD ["npm", "run", "dev", "--workspace=@energy/ingest"]

FROM base AS build
RUN npm ci
COPY . .
RUN npm run build --workspace=@energy/ingest

FROM base AS production-dependencies
ENV NODE_ENV=production
RUN npm ci --omit=dev

FROM node:24-alpine AS production
ENV NODE_ENV=production
WORKDIR /workspace
COPY --from=production-dependencies --chown=node:node /workspace/node_modules ./node_modules
COPY --from=build --chown=node:node /workspace/packages/contracts/dist ./packages/contracts/dist
COPY --from=build --chown=node:node /workspace/packages/contracts/package.json ./packages/contracts/package.json
COPY --from=build --chown=node:node /workspace/apps/ingest/dist ./apps/ingest/dist
COPY --from=build --chown=node:node /workspace/apps/ingest/package.json ./apps/ingest/package.json
# Key values (config/app-settings.json), read when the service starts.
COPY --from=build --chown=node:node /workspace/config ./config
USER node
CMD ["node", "apps/ingest/dist/main.js"]
