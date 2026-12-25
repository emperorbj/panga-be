# Builds the app. Nothing from this stage is shipped, except what we copy.
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json nest-cli.json prisma7.config.ts ./
COPY prisma ./prisma
COPY src ./src
# Generating the client needs an address, but doesn't connect to it.
RUN DIRECT_URL=postgresql://unused npx prisma generate \
  && npm run build \
  && npm prune --omit=dev --omit=optional

FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
USER node
# The worker uses the same image, with: node dist/worker.js
CMD ["node", "dist/main.js"]
