# ─── Stage 1: Build ──────────────────────────────────────────────────────────
FROM node:22-slim AS builder
WORKDIR /app

COPY package*.json ./
COPY scripts ./scripts
RUN npm ci

COPY tsconfig.json ./
COPY src ./src

RUN npm run build

# ─── Stage 2: Runtime ─────────────────────────────────────────────────────────
# node:22-slim (Debian/glibc) is required — onnxruntime-node ships prebuilt
# glibc binaries and does NOT support Alpine/musl.
FROM node:22-slim AS runtime
WORKDIR /app

# Production dependencies only (includes fastembed + onnxruntime-node)
COPY package*.json ./
COPY scripts ./scripts
RUN npm ci --omit=dev --ignore-scripts=false

# Compiled ESM output from the builder
COPY --from=builder /app/dist ./dist

# Directories mounted as Docker volumes at runtime
RUN mkdir -p /app/.docs /app/.cache/models

EXPOSE 3000

# Node.js 22 ships built-in fetch — no extra tooling needed for the healthcheck
HEALTHCHECK --interval=30s --timeout=10s --start-period=90s --retries=3 \
  CMD node -e \
    "fetch('http://localhost:3000/health')\
      .then(r => r.ok ? process.exit(0) : process.exit(1))\
      .catch(() => process.exit(1))"

CMD ["node", "dist/index.js"]
