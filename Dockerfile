FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY src ./src
COPY public ./public
RUN mkdir -p data uploads/avatar uploads/image uploads/video uploads/file
ENV PORT=3000
EXPOSE 3000
CMD ["node", "src/server.js"]
