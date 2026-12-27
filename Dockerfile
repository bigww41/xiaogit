FROM node:22.24.0-alpine3.25 AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --omit=dev

FROM node:22.24.0-alpine3.25 AS runtime
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=5178
WORKDIR /app
COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node server.mjs github.mjs package.json ./
COPY --chown=node:node public ./public
USER node
EXPOSE 5178
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||5178)+'/status').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.mjs"]
