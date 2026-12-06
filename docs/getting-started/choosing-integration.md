# Choose how to connect

There are six ways to get your app's data into FlareLog. Five of them need no change to your code. Only the SDK, or OpenTelemetry AI spans, tracks AI cost and margin per customer.

## 1. Pick a way to connect

| Way to connect | Code change | What you get | Best for |
|---|---|---|---|
| **[SDK](#sdk)** | One `npm install` | AI cost and margin per customer, errors, logs, traces | Every app, and the only full option on Vercel's Hobby plan |
| **[Cloudflare log export](/platforms/cloudflare-workers#cloudflare-export)** | None, one click | Console output, uncaught exceptions, failed invocations | Any Worker, including Rust (workers-rs) Workers |
| **[Cloudflare Tail Worker](/platforms/cloudflare-workers#tail-worker)** | None, but you deploy one extra Worker | Crashes, exceptions with the stack, CPU time and memory per request | Workers Paid and Enterprise plans |
| **[Vercel log drain](/platforms/vercel#vercel-drain)** | None, one click | Function and edge logs, failed requests | Vercel Pro and Enterprise teams |
| **[Supabase log drain](/platforms/supabase)** | None, one click | Database errors, Edge Function output, failed requests | Supabase Pro plan and above |
| **[OpenTelemetry](/otel-integration/overview#otlp-endpoint)** | Point your exporter at FlareLog | Logs and traces, plus AI cost if you send GenAI spans | Apps already instrumented with OpenTelemetry |

You'll find every option in your FlareLog project under **Settings → Connect**.

::: tip You can combine them
A no-code drain catches everything your platform logs, including crashes the SDK never sees. Add the SDK on top to track AI calls and their cost per customer. Both send to the same project.
:::

## 2. If you use the SDK, pick your integration {#sdk}

Install once:

```bash
npm install @flarelog/sdk
```

Then use the integration for your framework. If you don't use a framework, use the one for your platform.

| Your stack | Import | What you get |
|---|---|---|
| **[Next.js](/frameworks/nextjs)** | `@flarelog/sdk/next` | `withFlareLog`, `req.logger` and `req.traceId` |
| **[Hono](/frameworks/hono)** | `@flarelog/sdk/hono` | `honoMiddleware`, `c.get("logger")` |
| **[Express](/frameworks/express)** | `@flarelog/sdk/express` | `expressMiddleware` and `expressErrorHandler`, `req.logger` |
| **[TanStack Start](/frameworks/tanstack-start)** (and [Lovable](/platforms/lovable)) | `@flarelog/sdk/tanstack-start` | Request middleware that reads Worker env bindings |
| **[React](/guides/browser)** (browser) | `@flarelog/sdk/react` | `FlareLogErrorBoundary`, `useFlareLog` hook |
| **[Cloudflare Workers](/platforms/cloudflare-workers)** (no framework) | `@flarelog/sdk/cf-workers` | `workerFetch`, OTel spans, `ctx.waitUntil` flush |
| **[Vercel](/platforms/vercel)** (no Next.js) | `@flarelog/sdk/vercel` | `withVercelServerless` and `withVercelEdge` |
| **[Node.js](/guides/nodejs)**, [Bun, Deno and others](/guides/runtimes) | `@flarelog/sdk` | The core `flarelog()` logger |

Every integration tracks AI calls when you pass `ai: true`. See the [quickstart](/getting-started/quickstart) to tag calls with the customer and plan.

## Common questions

- **Next.js on Vercel?** Use `@flarelog/sdk/next`. It works on any host; Vercel is only where it runs.
- **React on Vercel?** Use `@flarelog/sdk/react` in the browser and `@flarelog/sdk/next` for API routes.
- **Vercel without Next.js?** Use `@flarelog/sdk/vercel` for standalone `api/` routes, Edge Functions and Middleware.
- **Hono on Cloudflare Workers?** Use `@flarelog/sdk/hono`. Add `@flarelog/sdk/cf-workers` only if you also want `workerFetch`.
- **Express on Vercel?** Use `@flarelog/sdk/express`. It runs on Node.js under the hood.
- **Workers written in Rust?** The SDK is JavaScript only. Use the [Cloudflare log export](/platforms/cloudflare-workers#cloudflare-export), which works for any Worker.

> **Rule of thumb:** pick the framework integration first. Use a platform integration (`cf-workers`, `vercel`) only for handlers that don't use a framework.
