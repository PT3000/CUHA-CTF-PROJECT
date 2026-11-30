FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8010 SANTA_DATA_DIR=/var/lib/santa/state
RUN mkdir -p /var/lib/santa/state && chown node:node /var/lib/santa/state && chmod 700 /var/lib/santa/state
COPY server.mjs game.mjs dispatch.mjs dispatch.json ./
COPY public/ ./public/
USER node
EXPOSE 8010
CMD ["node", "server.mjs"]
