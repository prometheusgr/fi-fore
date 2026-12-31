# fi-fore production server (multi-household, self-hosted target).
# See src/server-production.ts for the entry point this image runs.

FROM node:22-bookworm-slim AS builder

# better-sqlite3 13+ ships N-API prebuilds for linux-x64/arm64 inside its
# package, so no compiler toolchain or rebuild step is needed (#1833).

WORKDIR /app

COPY package.json package-lock.json ./
# --ignore-scripts: this image needs no dependency's install script.
# ELECTRON_SKIP_BINARY_DOWNLOAD keeps `electron` installable as a resolvable
# package (src/utils/pathUtils.ts does `require("electron")` and catches the
# non-Electron-runtime error) without pulling its ~100MB+ binary.
ENV ELECTRON_SKIP_BINARY_DOWNLOAD=1
RUN npm ci --ignore-scripts
# With the binary download skipped, node_modules/electron/index.js has no
# path.txt and throws synchronously on `require("electron")` (before
# src/utils/pathUtils.ts's own try/catch around app.isPackaged ever runs —
# the throw happens at require() time, not at that property access). This
# server never launches Electron; requiring the package only needs to
# resolve to *some* path string, so a stub satisfies it without the binary.
RUN echo "electron" > node_modules/electron/path.txt

COPY tsconfig.json ./
COPY scripts ./scripts
COPY src ./src
COPY public ./public
RUN npm run build \
    && npm prune --omit=dev
# `npm prune --omit=dev` removes `electron` (a devDependency) along with the
# rest of the dev toolchain, but src/utils/pathUtils.ts still does a
# top-level `require("electron")` that only ever needs to resolve to a
# module — it's never actually invoked in server mode. Replace the pruned
# package with a minimal stub so that require still succeeds without
# reinstalling the full package (and its skipped-but-still-large download
# machinery) in the runtime stage.
RUN rm -rf node_modules/electron && mkdir node_modules/electron \
    && echo '{"name":"electron","version":"0.0.0-stub","main":"index.js"}' > node_modules/electron/package.json \
    && echo 'module.exports = "electron";' > node_modules/electron/index.js

FROM node:22-bookworm-slim AS runtime

ENV NODE_ENV=production \
    FIFORE_DATA_DIR=/data \
    PORT=3000

WORKDIR /app

COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/public ./public
COPY package.json ./

# /data is a mount point, not a baked-in directory: the household data
# directory lives on a volume the operator attaches at `docker run`/compose
# time, per issue #124's acceptance criteria. Docker creates a fresh named
# volume (or an empty bind-mount target) owned by root, and the container
# runs as the non-root `node` user below, so the mount point is chowned here
# while still root — the volume's actual *contents* inherit that ownership
# once mounted, since Docker only applies a new mount's ownership from the
# image's directory at first creation.
RUN mkdir -p /data && chown node:node /data
VOLUME ["/data"]
EXPOSE 3000

USER node

CMD ["node", "dist/server-production.js"]
