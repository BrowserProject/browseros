# Everything is pinned by digest; .github/dependabot.yml proposes updates.
FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS node

FROM node AS manifests
WORKDIR /src
COPY apps ./apps
COPY packages ./packages
RUN find . -type f ! -name package.json -delete

FROM node AS build
WORKDIR /opt/browseros
COPY package.json package-lock.json ./
COPY --from=manifests /src ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY tools ./tools
COPY docs/spec ./docs/spec
COPY examples ./examples
COPY apps ./apps
COPY packages ./packages
RUN npm run build && npm run bundle

# Node.js itself and the bundled server; no package manager, no node_modules.
FROM alpine:3.25.1@sha256:deacde40308b959536d03736c06b3d40e090189155a25fe244ec5c606cf9dc2e
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/lib/libstdc++.so.6 /usr/lib/libgcc_s.so.1 /usr/lib/
WORKDIR /opt/browseros
ENV NODE_ENV=production BIND=0.0.0.0 REVIEWER=dist/server/inspect.mjs NODE_OPTIONS=--max-old-space-size=448
COPY --from=build /opt/browseros/dist ./dist
COPY --from=build /opt/browseros/apps/desktop/dist ./apps/desktop/dist
COPY apps/browser-lite ./apps/browser-lite
COPY docs/spec ./docs/spec
USER 1000:1000
EXPOSE 5173 5174 5175 5176
HEALTHCHECK --interval=10s --timeout=5s --start-period=60s --start-interval=1s CMD ["wget","-q","-O","/dev/null","http://127.0.0.1:5173/health/ready"]
CMD ["node","dist/server/start.js"]
