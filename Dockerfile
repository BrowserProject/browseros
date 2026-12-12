FROM node:24-bookworm-slim AS build
WORKDIR /opt/browseros
COPY package*.json ./
COPY apps ./apps
COPY packages ./packages
RUN npm ci
COPY tools ./tools
COPY docs/spec ./docs/spec
COPY examples ./examples
RUN npm run build && npm prune --omit=dev
FROM node:24-bookworm-slim
ENV NODE_ENV=production BIND=0.0.0.0
WORKDIR /opt/browseros
COPY --from=build --chown=node:node /opt/browseros ./
USER node
EXPOSE 5173 5174 5175 5176
CMD ["node","--import","tsx","apps/api/start.ts"]
