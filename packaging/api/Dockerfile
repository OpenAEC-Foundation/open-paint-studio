# Paint as an API service: the headless tools over REST and MCP (services/cloud.ts).
# Build from the repository root: docker build -f packaging/api/Dockerfile .
#
# Both stages run on the target platform, not on $BUILDPLATFORM: @napi-rs/canvas is a native
# module, so the installed binary must match the architecture the image runs on.
# CI builds each architecture on its own native runner.
FROM node:22-bookworm-slim AS build
WORKDIR /app
ENV CI=true
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# The packageManager field pins pnpm. Install that version with npm, only in this stage.
RUN npm install -g "$(node -p 'require("./package.json").packageManager.split("+")[0]')"
RUN pnpm install --frozen-lockfile
COPY tsconfig.json tsconfig.services.json ./
COPY services ./services
COPY shared ./shared
COPY src ./src
RUN pnpm build:services
# Keep only the production dependencies, from the same lockfile and the store filled above.
RUN rm -rf node_modules && pnpm install --prod --frozen-lockfile --offline

FROM node:22-bookworm-slim
# The canvas renderer needs a font for text layers.
RUN apt-get update \
 && apt-get install -y --no-install-recommends fonts-dejavu-core \
 && rm -rf /var/lib/apt/lists/*
ARG VERSION=unknown
ARG REVISION=unknown
LABEL org.opencontainers.image.title="OpenAEC Paint Studio API" \
      org.opencontainers.image.version=$VERSION \
      org.opencontainers.image.revision=$REVISION \
      org.opencontainers.image.source="https://github.com/OpenAEC-Foundation/open-paint-studio" \
      org.opencontainers.image.licenses="MIT"
ENV NODE_ENV=production PORT=8080 HOST=0.0.0.0
WORKDIR /app
# Owned by root, so the service cannot change its own code. Runs with a read-only root filesystem.
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist-services ./dist-services
COPY LICENSE THIRD_PARTY_NOTICES.md ./
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist-services/services/cloud.js"]
