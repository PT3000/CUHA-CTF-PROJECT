FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=8009

COPY server.mjs ./
COPY static/ ./static/

USER node
EXPOSE 8009
HEALTHCHECK --interval=30s --timeout=3s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.mjs"]
