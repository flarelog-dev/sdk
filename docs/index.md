---
layout: home
title: AI agent spending limits and LLM cost tracking

hero:
  name: FlareLog Docs
  text: Control AI agent spending
  tagline: Limit calls per run, stop repeated tool calls and see which customers cost more in AI than they pay. One TypeScript SDK, zero runtime dependencies, no proxy.
  actions:
    - theme: brand
      text: Limit an agent run
      link: /ai-observability/run-guard
    - theme: alt
      text: Track cost per customer
      link: /getting-started/quickstart

features:
  - title: Stop runaway agents
    details: Set call and spending limits for one run. Catch repeated tool calls before the tool executes again.
    link: /ai-observability/run-guard
    linkText: Try the offline demo
  - title: Preview monthly budgets
    details: Replay historical calls locally to see which customers a new limit would affect and how much those calls cost.
    link: /ai-observability/budget-simulation
    linkText: Compare spending limits
  - title: Cost per customer
    details: Tag AI calls with the customer, feature and plan. FlareLog prices every call and shows margin per customer and per plan.
    link: /ai-observability/#cost-and-margin-per-customer
    linkText: Tag your AI calls
  - title: Works with your stack
    details: Node.js, Next.js, Vercel, Cloudflare Workers, Hono, Express, TanStack Start, Lovable and the browser. Or connect Vercel, Cloudflare or Supabase with no code.
    link: /getting-started/choosing-integration
    linkText: Ways to connect
  - title: Errors and logs
    details: console.error and uncaught errors are captured on their own. Add structured logs, breadcrumbs and child loggers when you need them.
    link: /core-api/
    linkText: Logging and errors
  - title: Any AI provider
    details: OpenAI, Anthropic, Workers AI, the Vercel AI SDK and any OpenAI-compatible API. Calls go straight to the provider.
    link: /ai-observability/
    linkText: AI overview
  - title: Ask your AI assistant
    details: Connect Claude, Cursor or Lovable to FlareLog over MCP and ask which customers cost the most, or why a route is failing.
    link: https://flarelog.dev/vibe-coding/ai-debugging
    linkText: Set up MCP
  - title: OpenTelemetry native
    details: W3C trace propagation, GenAI semantic conventions, and export to FlareLog or any OTLP backend.
    link: /otel-integration/overview
    linkText: OTel integration
---

<div class="home-quickstart">

## Track AI cost per customer in three steps

**1. Install**

```bash
npm install @flarelog/sdk
```

**2. Turn it on** once, where your server starts

```ts
import { flarelog } from "@flarelog/sdk";

const logger = flarelog({
  apiKey: process.env.FLARELOG_API_KEY,
  ai: true, // AI calls: tokens and cost, per customer
});
```

**3. Tag each AI call** with the customer, feature and plan

```ts
await openai.chat.completions.create(
  { model: "gpt-4o-mini", messages },
  { headers: {
      "x-flarelog-user-id": customer.id,
      "x-flarelog-feature": "summarize",
      "x-flarelog-plan": customer.plan,
  } }
);
```

The SDK removes these headers before the request leaves your app. Type your plan prices once in the dashboard's AI tab to see margin per customer. [Full quickstart →](/getting-started/quickstart)

</div>
