# until: the page, its server and, when a contract is there, the relay. Built on the server from the folder deploy/ship.sh sends.
FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /until
COPY app ./app
COPY core ./core
RUN cd app && npm ci --omit=dev --ignore-scripts --no-audit --no-fund && cd ../core && npm ci --omit=dev --ignore-scripts --no-audit --no-fund
USER node
WORKDIR /until/app
EXPOSE 8080
CMD ["node", "server/relay.mjs"]
