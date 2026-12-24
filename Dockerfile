FROM node:22-alpine

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm config set registry https://registry.npmmirror.com
RUN npm ci --omit=dev

COPY . .

RUN npm run build

EXPOSE 8866

# Not through npm: it would sit between Docker's stop signal and the server.
CMD ["node", "src/server.js"]
