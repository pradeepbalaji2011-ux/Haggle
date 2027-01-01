FROM node:20-slim

WORKDIR /app

# Install production dependencies only
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund

# Copy application source
COPY server.js ./
COPY server ./server
COPY public ./public
COPY extension/manifest.json ./extension/manifest.json

ENV NODE_ENV=production
ENV PORT=8080
ENV DATA_DIR=/tmp/haggle-data

RUN mkdir -p /tmp/haggle-data && chown -R node:node /app /tmp/haggle-data
USER node

EXPOSE 8080

CMD ["node", "server/index.js"]
