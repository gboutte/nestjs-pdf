# Benchmark image for @gboutte/nestjs-pdf
# Build context: repository root (see benchmark/run.sh)

# --- 1. Build and pack the library from the current sources ---------------
FROM node:22-bookworm-slim AS lib
ENV PUPPETEER_SKIP_DOWNLOAD=1
WORKDIR /build
COPY package.json package-lock.json tsconfig.json ./
RUN npm ci --no-audit --no-fund --ignore-scripts
COPY src ./src
RUN npm run build && npm pack && mv gboutte-nestjs-pdf-*.tgz /nestjs-pdf.tgz

# --- 2. Benchmark app installing the packed library ------------------------
FROM node:22-bookworm-slim
ENV PUPPETEER_SKIP_DOWNLOAD=1

# Shared libraries needed by Chrome / Chromium / chrome-headless-shell
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates fonts-liberation libasound2 libatk-bridge2.0-0 libatk1.0-0 \
      libcairo2 libcups2 libdbus-1-3 libdrm2 libexpat1 libgbm1 libglib2.0-0 \
      libnspr4 libnss3 libpango-1.0-0 libx11-6 libx11-xcb1 libxcb1 libxcomposite1 \
      libxdamage1 libxext6 libxfixes3 libxkbcommon0 libxrandr2 libxshmfence1 \
    && rm -rf /var/lib/apt/lists/*

USER node
WORKDIR /home/node/app
COPY --chown=node:node benchmark/app/package.json benchmark/app/tsconfig*.json ./
COPY --from=lib --chown=node:node /nestjs-pdf.tgz /tmp/nestjs-pdf.tgz
# Install the lib like a real user would (packed tarball, not a symlink)
RUN node -e "const f='package.json',p=require('./'+f);p.dependencies['@gboutte/nestjs-pdf']='file:/tmp/nestjs-pdf.tgz';require('fs').writeFileSync(f,JSON.stringify(p,null,2))" \
    && npm install --no-audit --no-fund
COPY --chown=node:node benchmark/app/src ./src
RUN npm run build

# Install the browser at build time so no download happens during the benchmark
ARG BROWSER=chromium
ARG BROWSER_TAG=latest
ENV BENCH_BROWSER=${BROWSER}
RUN node node_modules/@gboutte/nestjs-pdf/dist/main.js install \
      --browser ${BROWSER} --tag ${BROWSER_TAG} --lock true

EXPOSE 3000
CMD ["node", "dist/main.js"]
