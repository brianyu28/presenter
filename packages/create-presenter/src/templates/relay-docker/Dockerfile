FROM node:24-alpine

WORKDIR /relay
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund

# Rooms are kept here, so presentations survive restarts. Mount a volume to keep them across deploys.
RUN mkdir /data && chown node:node /data
VOLUME /data
ENV PORT=8787
EXPOSE 8787

USER node
CMD ["npx", "presenter", "relay", "--data", "/data"]
