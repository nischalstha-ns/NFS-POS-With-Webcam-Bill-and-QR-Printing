# Linux-only container form of the print bridge, used by the optional
# `print-bridge` profile in ../docker-compose.yml. It talks to the HOST's
# CUPS through the bind-mounted /run/cups socket, so cups-client is the
# only extra package. On Windows/macOS run the bridge natively instead
# (start.bat / start.sh) — see README.md.
FROM node:20-alpine
RUN apk add --no-cache cups-client
WORKDIR /app
COPY server.js package.json ./
COPY adapters ./adapters
COPY lib ./lib
USER node
EXPOSE 1995
CMD ["node", "server.js"]
