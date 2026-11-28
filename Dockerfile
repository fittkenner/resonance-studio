FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8765 RESONANCE_MODE=preview
COPY --chown=node:node package.json server.mjs ./
COPY --chown=node:node studio ./studio
COPY --chown=node:node backend ./backend
USER node
EXPOSE 8765
CMD ["node", "server.mjs"]
