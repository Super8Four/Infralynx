FROM node:24-bookworm-slim AS tooling
WORKDIR /app
RUN npm install --global --ignore-scripts --no-audit --no-fund pnpm@11.25.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./

FROM tooling AS deps
RUN pnpm install --prod --frozen-lockfile --ignore-scripts

FROM tooling AS build
RUN pnpm install --frozen-lockfile --ignore-scripts
COPY tsconfig*.json ./
COPY src ./src
COPY client ./client
COPY public ./public
COPY library-data ./library-data
COPY tests ./tests
COPY tools ./tools
COPY deploy/*.ts ./deploy/
RUN pnpm check && pnpm test && pnpm build

FROM build AS verifier
RUN chmod -R a+rX /app/tools /app/tests /app/package.json
RUN apt-get update && apt-get install -y --no-install-recommends chromium fonts-liberation && rm -rf /var/lib/apt/lists/*
ENV HOME=/tmp VISUAL_DIR=/tmp/visual
USER node
CMD ["node","tools/visual.ts"]

FROM node:24-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production PORT=3000
COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/public ./public
COPY --from=build --chown=node:node /app/library-data ./library-data
COPY --chown=node:node migrations ./migrations
COPY --chown=node:node package.json LICENSE NOTICE ./
COPY --chown=node:node licenses ./licenses
USER node
EXPOSE 3000
CMD ["node","dist/main.js"]
