FROM node:22-alpine

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm config set registry https://registry.npmmirror.com
RUN npm ci --omit=dev

COPY . .

RUN npm run build

RUN chmod +x /app/scripts/*.sh 2>/dev/null || true

EXPOSE 8866

# Not through npm: it would sit between Docker's stop signal and the server.
CMD ["node", "src/server.js"]
