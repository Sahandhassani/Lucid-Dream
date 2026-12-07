FROM node:24-bookworm-slim
ENV NODE_ENV=production API_HOST=0.0.0.0 API_PORT=3001 ASTRAL_DATA_DIR=/data
WORKDIR /app
RUN mkdir -p /data && chown node:node /data && chmod 700 /data
COPY --chown=node:node package.json ./
COPY --chown=node:node dist ./dist
COPY --chown=node:node server ./server
COPY --chown=node:node seed ./seed
COPY --chown=node:node scripts ./scripts
USER node
EXPOSE 3001
CMD ["sh", "scripts/container-start.sh"]
