FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080
COPY --from=build /app/dist ./dist
COPY --from=build /app/public/audio ./public/audio
COPY --from=build /app/server.mjs ./server.mjs
COPY --from=build /app/lib/challenge.mjs /app/lib/challenge-guard.mjs \
  /app/lib/expected-answer.mjs /app/lib/midi-parser.mjs /app/lib/rate-limit.mjs \
  /app/lib/rate-limits.sql /app/lib/request-body.mjs /app/lib/server-secret.mjs ./lib/
USER node
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=3s --start-period=3s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:8080/healthz').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"]
CMD ["node", "server.mjs"]
