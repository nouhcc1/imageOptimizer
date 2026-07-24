# Build stage - Name it "builder" and lock it to Node 20
FROM node:26 AS builder

WORKDIR /app

COPY package*.json ./

# Install with longer timeout for sharp prebuilt binaries
RUN npm ci --omit=dev --fetch-timeout=60000 --fetch-retry-mintimeout=20000 --fetch-retry-maxtimeout=120000

# Final stage - slim for production, also locked to Node 20
FROM node:26-slim

WORKDIR /app

# Now Docker knows exactly where to pull these from
COPY --from=builder /app/node_modules ./node_modules
COPY . .

EXPOSE 3000

CMD ["npm", "start"]