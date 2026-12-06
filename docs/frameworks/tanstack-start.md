# TanStack Start

FlareLog records the errors your server functions throw, with their stack and the function's name, and logs every request your TanStack Start app handles with its status, duration and a trace ID. Your server code gets a logger on `context.logger` for its own logs.

Setup is two middlewares in `src/start.ts`. It works on Node, Vercel, Netlify, Cloudflare Workers and Lovable.

## Setup

### 1. Install the SDK

```bash
npm install @flarelog/sdk
```

### 2. Add your API key

In your FlareLog project, open **Settings → API keys**, create an **Ingest only** key, and add it as a server-side variable:

```bash
# .env
FLARELOG_API_KEY=fl_...
```

In production, add `FLARELOG_API_KEY` where your host keeps secrets: the Vercel or Netlify dashboard, `wrangler secret put FLARELOG_API_KEY` on Cloudflare, or the secrets panel on [Lovable](/platforms/lovable).

### 3. Add the middleware

Create `src/start.ts`, or add to the one you have:

```ts
// src/start.ts
import { createStart, createCsrfMiddleware } from "@tanstack/react-start";
import {
  tanstackStartMiddleware,
  tanstackStartServerFnMiddleware,
} from "@flarelog/sdk/tanstack-start";

export const startInstance = createStart(() => ({
  requestMiddleware: [
    createCsrfMiddleware({
      filter: (ctx) => ctx.handlerType === "serverFn",
    }),
    tanstackStartMiddleware(),
  ],
  functionMiddleware: [tanstackStartServerFnMiddleware()],
}));
```

- `tanstackStartMiddleware()` logs every request and gives your code `context.logger`.
- `tanstackStartServerFnMiddleware()` records errors thrown in server functions. TanStack Start catches those errors and sends them to the browser with HTTP status 200, so without it a failing server function looks like a successful request.

Both read `FLARELOG_API_KEY` on the first request, and send each request's logs before the response finishes, so none are lost when a serverless function or Worker stops.

::: warning Keep the CSRF middleware
TanStack Start 1.169 and later protects server functions from cross-site requests by itself, but only while your app has no `src/start.ts`. When you add one, include `createCsrfMiddleware()` as above, or your server functions lose that protection. On versions before 1.169, leave that line out.
:::

### 4. Check it works

Start your app and load a page. Within a few seconds, a `Request completed` log appears in your FlareLog project with the path, status and duration.

## Log from your server code

Server functions and server routes get a logger on `context.logger`. Each log carries the request's trace ID, method and path, so you can follow everything one request did.

```ts
import { createServerFn } from "@tanstack/react-start";

export const getOrder = createServerFn({ method: "GET" })
  .validator((data: { id: string }) => data)
  .handler(async ({ data, context }) => {
    context.logger.info("Looking up order", { orderId: data.id });

    const order = await db.orders.findById(data.id);
    if (!order) throw new Error("Order not found");
    return order;
  });
```

If `findById` fails or the order is missing, FlareLog records `Server function getOrder failed` with the error, its stack and the file, under the same trace ID as the request.

In a server route:

```ts
// src/routes/api/orders.$id.ts
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/orders/$id")({
  server: {
    handlers: {
      GET: async ({ params, context }) => {
        context.logger.info("Fetching order", { orderId: params.id });
        return Response.json(await db.orders.findById(params.id));
      },
    },
  },
});
```

To tag every log in a request with the signed-in user, make a child logger:

```ts
const log = context.logger.child({ userId: user.id });
log.info("Checkout started");
```

## Client errors

To record errors in the browser, such as a component that fails to render, report the errors TanStack Router catches. Use a second **Ingest only** key for this. It can send logs but not read them, so it's safe in your client bundle.

```bash
# .env
VITE_FLARELOG_API_KEY=fl_...
```

```ts
// src/router.tsx
import { createRouter } from "@tanstack/react-router";
import { flarelog } from "@flarelog/sdk";
import { routeTree } from "./routeTree.gen";

const clientLogger = flarelog({
  apiKey: import.meta.env.VITE_FLARELOG_API_KEY,
});

export function getRouter() {
  return createRouter({
    routeTree,
    defaultOnCatch: (error) => clientLogger.logError(error),
  });
}
```

`defaultOnCatch` runs for every error a route's error boundary catches, and your error components keep working. For other browser errors and React components outside the router, see [Browser & React](/guides/browser).

## What's logged automatically

| When | Message | Level | Fields |
|---|---|---|---|
| A request finishes | `Request completed` | INFO for 2xx and 3xx, WARN for 4xx, ERROR for 5xx | `status`, `durationMs`, `method`, `path`, `traceId` |
| A server function throws | `Server function <name> failed` | ERROR | the error and stack, `serverFn`, `file`, `durationMs`, `method`, `path`, `traceId` |
| A server route handler throws | `Request failed` | ERROR | the error and stack, `durationMs`, `method`, `path`, `traceId` |

When a loader throws while a page renders on the server, TanStack Start shows your error component and answers with status 500. That request is logged as `Request completed` at ERROR level, without the loader's error. To record the error itself, load the data with a server function: its errors are recorded.

Redirects and `notFound()` thrown from a server function aren't recorded as errors. Every error is rethrown after it's recorded, so TanStack Start handles it as before.

The trace ID comes from the request's `x-trace-id` header when it has one, and is generated otherwise.

## Configuration

### Your own logger

Pass a logger to both middlewares to set options such as sampling:

```ts
// src/start.ts
import { createStart, createCsrfMiddleware } from "@tanstack/react-start";
import { flarelog } from "@flarelog/sdk";
import {
  tanstackStartMiddleware,
  tanstackStartServerFnMiddleware,
} from "@flarelog/sdk/tanstack-start";

const logger = flarelog({
  apiKey: process.env.FLARELOG_API_KEY,
  sampleRate: 0.1,
});

export const startInstance = createStart(() => ({
  requestMiddleware: [
    createCsrfMiddleware({
      filter: (ctx) => ctx.handlerType === "serverFn",
    }),
    tanstackStartMiddleware(logger),
  ],
  functionMiddleware: [tanstackStartServerFnMiddleware(logger)],
}));
```

On Cloudflare Workers, secrets aren't available when the module loads. Pass a function instead, and it's called on each request:

```ts
import { env } from "cloudflare:workers";

const createLogger = () => flarelog({ apiKey: env.FLARELOG_API_KEY, workerMode: true });

tanstackStartMiddleware(createLogger);
tanstackStartServerFnMiddleware(createLogger);
```

### Where the key is read from

With no logger passed, the middlewares read `FLARELOG_API_KEY` from the first of these that has it:

1. `process.env`: Node, Vercel, Netlify, and Cloudflare Workers with `nodejs_compat`.
2. The `env` binding from `cloudflare:workers`: Cloudflare Workers and Lovable.

If neither has a key, logs go to the console only, with one warning that says so.

### Environment variables

| Variable | What it sets |
|---|---|
| `FLARELOG_API_KEY` | The project's ingest key. Required. |
| `FLARELOG_ENVIRONMENT` | The environment on each log, such as `production` or `preview`. |
| `FLARELOG_RELEASE` | The release on each log, such as a commit SHA. |
| `FLARELOG_SERVER_NAME` | The service name on each log. |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | Also sends logs to another OpenTelemetry backend. See [OpenTelemetry](/otel-integration/overview). |

## Requirements

- `@tanstack/react-start` 1.0 or later.
- `tanstackStartServerFnMiddleware()` and use without a type cast need `@flarelog/sdk` 2.15.0 or later. With `@tanstack/react-start` older than 1.150, add `as never` after each middleware, for example `tanstackStartMiddleware() as never`.
