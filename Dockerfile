# RADOF-Ai production image (M2)
#
# Packaging boundary, not a trust bypass: the image contains code and the Next.js build only.
# Every secret — SMTP credentials, the approval signing secret, provider keys, database tokens —
# is supplied at runtime through the environment and never appears in a layer.
#
# Three stages:
#   deps    — production dependencies only (nodemailer included, dev tooling excluded)
#   build   — the full dependency set, then `next build`
#   runner  — the built app on `node:20-alpine` as the non-root user `radof`

FROM node:20-alpine AS deps
WORKDIR /app
# A lockfile-only layer, so a source change does not reinstall dependencies.
COPY package.json package-lock.json ./
# `--omit=dev` after the lockfile install would still fetch dev packages; installing only the
# production set keeps the final image free of compilers, the test loader and drizzle-kit.
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

FROM node:20-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts && npm cache clean --force
COPY . .
# `next build` needs no secret: provider keys are read per request, and the migration files are
# read from disk at runtime (next.config.ts traces ./drizzle).
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM node:20-alpine AS runner
WORKDIR /app
# A dedicated unprivileged account. `adduser -S` creates a system user with no shell.
RUN addgroup -S radof && adduser -S radof -G radof

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    DATABASE_URL=file:/data/radof-ai.db \
    TOOLSPACE_ROOT=/toolspace

# Runtime mounts, both owned by the app user. They stay empty in the image so no data or user
# file can be baked in: `/data` holds the SQLite database, `/toolspace` is the only directory
# the file capability may touch.
RUN mkdir -p /data /toolspace && chown -R radof:radof /data /toolspace

COPY --from=deps --chown=radof:radof /app/node_modules ./node_modules
COPY --from=build --chown=radof:radof /app/.next ./.next
COPY --from=build --chown=radof:radof /app/public ./public
COPY --from=build --chown=radof:radof /app/drizzle ./drizzle
COPY --from=build --chown=radof:radof /app/next.config.ts ./next.config.ts
COPY --from=build --chown=radof:radof /app/package.json ./package.json
# The standalone stdio MCP entrypoint imports the same controlled-tool services as the web route.
# Ship their source and a small TypeScript loader so `npm run mcp:stdio` and `mcp:token` also work
# in the production image; no tests, docs, env files or build tooling beyond TypeScript are copied.
COPY --from=build --chown=radof:radof /app/src ./src
COPY --from=build --chown=radof:radof /app/scripts/radof-mcp.mjs /app/scripts/radof-mcp-token.mjs /app/scripts/radof-mcp-loader.mjs /app/scripts/register-app-loader.mjs ./scripts/
# `next.config.ts` and the MCP loader are TypeScript-aware; only the compiler is carried over from
# the build stage, while the other development dependencies stay out of the runtime image.
COPY --from=build --chown=radof:radof /app/node_modules/typescript ./node_modules/typescript

# No `.env` copy anywhere: the image must start with environment supplied by the orchestrator.

USER radof

EXPOSE 3000

# The health route is public by design, so the check needs no session and no secret.
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health > /dev/null || exit 1

CMD ["npm", "run", "start"]
