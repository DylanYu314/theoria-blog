# syntax=docker/dockerfile:1

# ⛔ bookworm-slim for BOTH stages, not Alpine. better-sqlite3 and sharp are
# native modules; both ship prebuilt glibc binaries, so nothing compiles here.
# Alpine (musl) forces a source build of both and roughly doubles build time for
# no gain. better-sqlite3@13 also declares `engines: node >=22`.
ARG NODE_IMAGE=node:22-bookworm-slim

# ---------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
# `npm ci` installs exactly what the lockfile pins and works on npm 10+, unlike
# `npm install`, which crashes on npm 10 resolving vitest's peers. See ADR-0002.
#
# ⛔ --ignore-scripts is load-bearing, not caution. better-sqlite3 ships a
# binding.gyp, and npm's DEFAULT behaviour for a package with binding.gyp and no
# install script is to run `node-gyp rebuild` - so it tries to compile from
# source even though the package already ships prebuilds/linux-x64.node, and
# fails here because this image has no Python or toolchain. node-gyp-build picks
# the prebuilt binary at require time, so no build step is needed at all.
#
# This also makes the container match local development, where npm 11's
# install-script gating skips the same scripts.
RUN npm ci --no-audit --no-fund --ignore-scripts

# ---------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .

# Baked into the image so /api/health can report what it was built from.
# ⛔ DATABASE_URL is deliberately NOT set: the build must not read the database.
# If any route does, this step fails - which is the whole guarantee behind
# ADR-0001, enforced here as well as in CI.
ARG GIT_SHA=unknown
ARG BUILT_AT=unknown
ENV GIT_SHA=${GIT_SHA} BUILT_AT=${BUILT_AT} NEXT_TELEMETRY_DISABLED=1
RUN npm run build

# The runtime image has no TypeScript and no src/, but the entrypoint must apply
# migrations before the server listens. esbuild bundles the migrate CLI into one
# CJS file; better-sqlite3 stays external and resolves from the traced
# node_modules that Next's standalone output already includes.
RUN npm run build:migrate && npm run build:recovery && npm run build:r2-scope && npm run build:presign-check && npm run build:variants-check && npm run build:media-sweep && npm run build:snapshot && npm run build:card-check

# ---------------------------------------------------------------------------
# The final stage never compiles and never installs.
FROM ${NODE_IMAGE} AS runner
WORKDIR /app

ARG GIT_SHA=unknown
ARG BUILT_AT=unknown
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    GIT_SHA=${GIT_SHA} \
    BUILT_AT=${BUILT_AT} \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    DATABASE_URL=/data/blog.db
# ⭐ Node does not read the cgroup memory limit. Without this V8 grows past the
# container's 384M ceiling and the OOM killer takes the container instead of V8
# running a GC - which on a shared droplet risks taking MiO's memory with it.
ENV NODE_OPTIONS=--max-old-space-size=256

# Litestream, pinned by version AND sha256. A pinned version alone still trusts
# whatever that tag points at today.
ARG LITESTREAM_VERSION=0.5.17
ARG LITESTREAM_SHA256=cfb371176d164437ae869f8351cfde49bd1804ae71c61923f75c9cba9c9c006d
ADD https://github.com/benbjohnson/litestream/releases/download/v${LITESTREAM_VERSION}/litestream-${LITESTREAM_VERSION}-linux-x86_64.tar.gz /tmp/litestream.tar.gz
RUN echo "${LITESTREAM_SHA256}  /tmp/litestream.tar.gz" | sha256sum -c - \
    && tar -C /usr/local/bin -xzf /tmp/litestream.tar.gz litestream \
    && rm /tmp/litestream.tar.gz \
    && litestream version

COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/public ./public
# Migrations are applied by the entrypoint at startup, so they must be present
# in the runtime image, not only at build time.
COPY --from=builder /app/drizzle ./drizzle
COPY --from=builder /app/dist/migrate.cjs ./migrate.cjs
# ⛔ Recovery codes must be generatable ON THE DROPLET, which has no repo, no
# tsx and no src/. Without this bundle the documented command is impossible to
# run where it actually matters, and Phase 0 cannot be finished.
COPY --from=builder /app/dist/recovery-codes.cjs ./recovery-codes.cjs

# ⛔ #109. The media token's scope can only be proved where the credential IS,
# and that is .env.prod on the droplet - which has no repo, no tsx and no src/.
# The same fact made the recovery-codes command unrunnable twice.
COPY --from=builder /app/dist/r2-scope-check.cjs ./r2-scope-check.cjs

# ⛔ #110. The unit tests assert what is IN the presigned url; only a real
# request proves R2 ENFORCES it. Same reason as above: the credential is on the
# droplet, and the droplet has no repo.
COPY --from=builder /app/dist/presign-check.cjs ./presign-check.cjs

# ⛔ #111. The memory ceiling is the deliverable, and a measurement is only valid
# in the environment it was taken in. My laptop has 16 cores and no cgroup limit;
# it can say nothing useful about a 384 MB container on the box MiO shares.
COPY --from=builder /app/dist/variants-check.cjs ./variants-check.cjs

# ⭐ #219 - the media sweep. A bundle for the same reason as the three above: the
# credential lives on the droplet, and the droplet has no repo, no tsx and no src/.
#
# ⛔ Dry run by default. `--delete` applies, and these bytes are worse than GHCR's -
# an image there can be rebuilt from its tag, a photograph cannot.
#
#   docker exec blog-prod-web-1 node /app/media-sweep.cjs
COPY --from=builder /app/dist/media-sweep.cjs ./media-sweep.cjs

# ⭐ #382 - the daily backup copies, by hand: list, take, get, check. It never deletes.
#
#   docker exec blog-prod-web-1 node /app/snapshot.cjs list
COPY --from=builder /app/dist/snapshot.cjs ./snapshot.cjs

# ⭐ #118 - the social card's fonts, read from disk at publish (src/og/card.tsx), and
# the check that draws one under the real 384 MB ceiling. ⛔ Without the fonts the
# image builds, starts and serves every page; only a publish notices, as a card note.
#
#   docker exec blog-prod-web-1 node /app/card-check.mjs
COPY --from=builder /app/assets/og ./assets/og
COPY --from=builder /app/dist/card-check.mjs ./card-check.mjs
COPY deploy/litestream.yml /etc/litestream.yml
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh

RUN mkdir -p /data && chown -R node:node /data /app
USER node

EXPOSE 3000
ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
