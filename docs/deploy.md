# Deployment

LumaAI is deployed as one Node process: the production server serves the Vite build and the `/api` tRPC endpoint. Build the client and bundled server with `pnpm build`, then run `pnpm start` (which executes `NODE_ENV=production node dist/index.js`). The server must bind the platform-provided `PORT`; the current container defaults to 3000.

## Local production check

```bash
pnpm install
pnpm build
PORT=3000 pnpm start
```

Keep `MANUS_API_KEY` and all other private values server-side. The browser calls the same origin by default; if the deployment supplies an explicit API base, configure the client through the platform's Vite environment mechanism rather than embedding secrets.

## Render

Create a Render Web Service from the repository. Use the native Node environment with:

- Build command: `corepack enable && pnpm install --frozen-lockfile && pnpm build`
- Start command: `pnpm start`
- Health check: the application/API health route used by the hosting setup, or `/api/trpc/ai.status` if your Render check can issue the tRPC query.

Set the environment variables listed below in Render's dashboard. Render terminates TLS and forwards the service `PORT`; do not hard-code a public port or expose the LLM key to Vite.

## Fly.io / Docker

The repository's Dockerfile is intentionally small and is suitable for Fly.io:

```dockerfile
FROM node:22-bookworm-slim
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@10.18.0 --activate
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches
RUN CI=1 pnpm install --frozen-lockfile
COPY . .
RUN pnpm build
ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000
CMD ["node", "dist/index.js"]
```

Deploy with the normal Fly launch/deploy flow, set the app's internal port to 3000, and provide secrets with `fly secrets set MANUS_API_KEY=... MANUS_API_URL=...`. Fly's `PORT` can be passed into the process if the app's service configuration uses another internal port, but the Node server and health checks must agree.

## Static frontend hosting is not a complete deployment

A static Vercel or Netlify deployment can serve the Vite assets, but it cannot replace the Express/tRPC `/api` server. Deploy the Node server separately (Render, Fly, or another service), then configure the frontend's Vite API-base setting to the public server URL at build time (for example a `VITE_API_BASE` value supported by the client configuration). Configure CORS, cookies, and HTTPS deliberately when origins differ. Do not put `MANUS_API_KEY`, `MANUS_JWT_SECRET`, database credentials, or OAuth secrets in any `VITE_*` variable: Vite bundles `VITE_*` values into browser JavaScript. If the static host has a rewrite/proxy, route `/api/*` to the separately deployed Node service and keep browser calls same-origin.

## Environment variables

The complete example is in [`.env.example`](../.env.example). Important production values are:

- `NODE_ENV=production` and `PORT` (the host normally supplies both/PORT).
- `MANUS_PROJECT_ID`, `MANUS_JWT_SECRET`, and `MANUS_OAUTH_API_URL` for platform session/auth integration.
- `MANUS_API_URL` and `MANUS_API_KEY` for the server-side Manus gateway; the key never goes to the browser.
- `LUMA_AI_MODEL` to override the default `claude-sonnet-4-6`.
- `DATABASE_URL` when the deployment uses the Drizzle database, and `OWNER_OPEN_ID` only when the application needs the legacy owner hint.

The AI suggestion route remains available only when both `MANUS_API_URL` and `MANUS_API_KEY` are configured. Local editing, storage, rendering, and non-cloud AI fallbacks do not require those gateway variables.
