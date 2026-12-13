# Playwright base image includes OS deps + browsers under PLAYWRIGHT_BROWSERS_PATH (/ms-playwright).
# Build from repository root:
#   docker build -f packages/db/Dockerfile .
FROM mcr.microsoft.com/playwright:v1.59.1-noble

WORKDIR /app

RUN corepack enable && corepack prepare pnpm@10 --activate

COPY . .

# Keep install command compatible with older pnpm CLIs in base images.
RUN pnpm install

# Vite reads VITE_* settings at build time. Railway passes service variables
# to a Dockerfile build only when they are declared here.
ARG VITE_ATMOMETRICS_URL
ARG VITE_ATMOMETRICS_TOKEN
ARG VITE_ATMOMETRICS_TARGET_DID

RUN pnpm build

ENV NODE_ENV=production

CMD ["bash"]
