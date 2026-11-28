# Quickstart

See what each customer costs you in AI, and what they pay, in about five minutes. You'll need a Node.js, Next.js, Vercel, Cloudflare Workers or browser app that calls an AI provider.

::: info Only need logs and errors?
Vercel, Cloudflare and Supabase can send their logs to FlareLog with one click and no code. See [ways to connect](/getting-started/choosing-integration). This quickstart uses the SDK, which is what tracks AI cost per customer.
:::

## 1. Get an API key

Sign in at [flarelog.dev](https://flarelog.dev/login), create a project and copy its API key. Store it as an environment variable:

```bash
FLARELOG_API_KEY=fl_your_api_key
```

## 2. Install the SDK

```bash
npm install @flarelog/sdk
```

No other packages are needed. The SDK has zero dependencies.

## 3. Turn it on

Create the logger once, where your server starts:

```ts
import { flarelog } from "@flarelog/sdk";

export const logger = flarelog({
  apiKey: process.env.FLARELOG_API_KEY,
  ai: true,
});
```

`ai: true` records every call to OpenAI, Anthropic, Workers AI and other providers: model, tokens, latency and cost. Errors and `console.error` are captured too.

::: tip Cloudflare Workers, Next.js and other frameworks
Environment variables and request handling differ per platform. Your integration guide shows where this code goes: [Cloudflare Workers](/platforms/cloudflare-workers), [Next.js](/frameworks/nextjs), [Vercel](/platforms/vercel), [Hono](/frameworks/hono), [Lovable](/platforms/lovable), or [all integrations](/getting-started/choosing-integration).
:::

## 4. Tag each AI call

Add three headers to say which customer, feature and plan the call is for:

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

The SDK reads these headers and removes them before the request is sent, so your AI provider never sees them.

Prefer not to touch every call? Wrap the request handler instead, and every AI call inside it is tagged:

```ts
import { withAIContext } from "@flarelog/sdk";

await withAIContext({ userId: user.id, plan: user.plan, feature: "chat" }, () => handle(req));
```

See [cost and margin per customer](/ai-observability/#cost-and-margin-per-customer) for every option and which runtimes support `withAIContext()`.

## 5. See cost and margin

Make a few AI calls, then open your project's **AI** tab on [flarelog.dev](https://flarelog.dev):

1. **Customers** lists each customer's AI cost, calls and errors.
2. Open **Plan prices** and type each plan's monthly price once, such as `pro` at `$49`. Plan names must match the `x-flarelog-plan` values you send.
3. The **Margin** column appears: what each customer pays minus what they cost you in AI. **Plans** shows the average per plan.

No Stripe connection or billing access is needed.

## Next steps

- [Ask your AI assistant](https://flarelog.dev/vibe-coding/ai-debugging) which customers cost the most, over MCP.
- [Log and capture errors](/core-api/) with structured logs, breadcrumbs and child loggers.
- [Add a price override](/ai-observability/#configuration) for a custom or fine-tuned model.
