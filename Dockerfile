# Praxis automaton image: praxis-automaton:latest
#
# Built on Blake's Mac with:  docker build -t praxis-automaton:latest .
# Praxis starts one container per automaton (256 MB, half a CPU) and passes PRAXIS_* and
# ANTHROPIC_API_KEY as environment variables; nothing secret is baked into the image.

FROM node:22-bookworm-slim AS build
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ \
 && rm -rf /var/lib/apt/lists/*
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages ./packages
RUN pnpm install --frozen-lockfile
COPY tsconfig.json ./
COPY src ./src
RUN pnpm exec tsc && CI=true pnpm prune --prod

FROM node:22-bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends git ca-certificates curl \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --create-home --shell /bin/bash automaton
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY constitution.md LICENSE ./
# The constitution sits in the agent's state folder, owned by root and read-only to the agent.
RUN mkdir -p /home/automaton/.automaton \
 && cp /app/constitution.md /home/automaton/.automaton/constitution.md \
 && chown automaton:automaton /home/automaton/.automaton \
 && chmod 444 /home/automaton/.automaton/constitution.md
# The app code belongs to root and is read-only to the agent; it works in its home folder.
USER automaton
ENV HOME=/home/automaton NODE_ENV=production
WORKDIR /home/automaton
CMD ["node", "/app/dist/index.js", "--run"]
