# AI cost and observability

> Zero-config instrumentation for AI calls — capture tokens, latency, cost, and tool calls across OpenAI, Anthropic, Cloudflare Workers AI, Vercel AI SDK, and any OpenAI-compatible gateway.

## Why

Every team adding LLM calls to their app hits the same wall:

- **No idea what they're spending.** Cloudflare's cost metrics lag 15–60 minutes. OpenAI's usage dashboard refreshes daily. By the time you notice a $500 spike from a runaway loop, it's already billed.
- **No idea what's slow.** A 30-second chat completion feels like "the model is thinking" — but is it TTFB (cold start), generation speed, or network? Without per-call latency breakdowns, you can't tell.
- **No idea what's failing.** Rate limits, context-length errors, fallback chains, retry storms — these get logged as generic 500s, if they're logged at all.
- **No idea which agents are doing what.** Tool calls happen inside a streaming response, the SDK doesn't expose them, and your dashboard shows a single black box.

FlareLog's AI module fixes all four. One `npm install`, one function call, full visibility.

## Quick start

### 1. Install

```bash
npm install @flarelog/sdk
```

The AI module ships as a subpath export — no extra package needed.

### 2. Enable

**Zero-config (recommended):**

```ts
import { flarelog } from "@flarelog/sdk";

const logger = flarelog({
  apiKey: process.env.FLARELOG_API_KEY!, // optional — works console-only without
  ai: true, // one flag — every fetch() to OpenAI/Anthropic/etc. is captured
});
```

Or pass full config for fine-grained control:

```ts
const logger = flarelog({
  apiKey: process.env.FLARELOG_API_KEY!,
  ai: {
    captureSamples: true,
    priceOverrides: { "gpt-4o": { input: 2.5, output: 10 } },
  },
});
```

Use `logger.disposeAI()` to remove instrumentation, or `logger.destroy()` to
clean up everything at once.

**Alternative — `flarelogAI()` (re-exported from the main package):**

```ts
import { flarelog, flarelogAI } from "@flarelog/sdk";

const logger = flarelog({
  apiKey: process.env.FLARELOG_API_KEY!,
});

const handle = flarelogAI(logger);
// handle.dispose() to remove instrumentation later
```

### 3. Use your AI SDK as usual

```ts
// OpenAI
await fetch("https://api.openai.com/v1/chat/completions", {
  method: "POST",
  headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
  body: JSON.stringify({
    model: "gpt-4o-mini",
    messages: [{ role: "user", content: "Hello" }],
  }),
});

// Anthropic
await fetch("https://api.anthropic.com/v1/messages", {
  method: "POST",
  headers: {
    "x-api-key": process.env.ANTHROPIC_API_KEY!,
    "anthropic-version": "2023-06-01",
  },
  body: JSON.stringify({
    model: "claude-3-5-sonnet-20241022",
    max_tokens: 1024,
    messages: [{ role: "user", content: "Hello" }],
  }),
});
```

Each call now produces:
- An OTel span named `chat <model>` with `gen_ai.*` semantic attributes
- A structured log entry with `flarelog.kind: "ai_call"` containing the full `AICallRecord`

Then open the **AI observability dashboard** at [flarelog.dev/ai-observability](https://flarelog.dev/ai-observability) to see tokens, cost, latency, and errors for every call — no querying needed.

> **Streaming?** For OpenAI-compatible providers, set `stream_options: { include_usage: true }` on streaming requests so token counts are captured. Anthropic and Workers AI capture usage automatically. See [Streaming & Token Usage](streaming-tokens).

> **No OpenAI key yet?** [Try it with mocked calls](try-without-a-key) to see cost per customer in the dashboard without spending anything.

## How fetch interception works

FlareLog uses an **inert pre-wrapper** pattern to ensure interception works even when AI SDK clients (OpenAI, Anthropic) are constructed before `flarelogAI()` or `ai: true` is used.

**The problem:** The OpenAI SDK (`openai` v4+) and Anthropic SDK (`@anthropic-ai/sdk`) both capture `globalThis.fetch` at construction time (`this.fetch = options.fetch ?? getDefaultFetch()`) and cache it for the client's lifetime. A naive patch to `globalThis.fetch` after construction is invisible to these clients.

**The solution:** When the SDK is imported, it installs a lightweight pass-through wrapper on `globalThis.fetch`. This wrapper is **inert** — it adds near-zero overhead (~2-5ns/call) and simply delegates to the real fetch. When `ai: true` or `flarelogAI()` is activated, the wrapper "activates" and begins intercepting AI calls.

```
import { flarelog }     →  globalThis.fetch = inertWrapper (pass-through)
new OpenAI()             →  this.fetch = inertWrapper (SDK captures our wrapper)
flarelog({ ai: true })   →  inertWrapper activates → interception begins
```

This means the **vast majority of users** don't need to think about ordering — `ai: true` works regardless of when the SDK client was constructed.

**Edge case:** If the AI SDK client is constructed in a separate file that's imported *before* `@flarelog/sdk` (e.g. a `lib/openai.ts` module imported at the top of the entry point), the client captures the raw native fetch. In that case, use [`wrapClient()`](#wrapclient-client) after enabling AI.

### 4. (Optional) Instrument Workers AI

Workers AI uses a binding, not fetch, so it needs a separate wrapper:

```ts
import { wrapWorkersAI } from "@flarelog/sdk/ai";

export default {
  async fetch(req, env, ctx) {
    const ai = wrapWorkersAI(env.AI, logger);
    const result = await ai.run("@cf/meta/llama-3.3-70b-instruct-fp8-fast", {
      messages: [{ role: "user", content: "Hello" }],
    });
    return Response.json(result);
  },
};
```

### 5. Vercel AI SDK

Nothing to add. The AI SDK's providers (`@ai-sdk/openai`, `@ai-sdk/anthropic`, `@ai-sdk/google`, ...) call `fetch()`, so `ai: true` records `generateText`, `streamText` and `generateObject` calls with their tokens and cost, streaming included. That covers `openai("gpt-4o")`, which calls OpenAI's Responses API, as well as `openai.chat(...)`.

To see cost per customer, pass the [attribution headers](#cost-and-margin-per-customer) with the AI SDK's `headers` option. The SDK removes them before the request is sent:

```ts
import { generateText } from "ai";
import { openai } from "@ai-sdk/openai";

const { text } = await generateText({
  model: openai("gpt-4o-mini"),
  prompt,
  headers: {
    "x-flarelog-user-id": user.id,
    "x-flarelog-feature": "chat",
    "x-flarelog-plan": user.plan,
  },
});
```

Not using `ai: true`? Wrap the call with [`withFlarelog()`](#withflarelog-call-opts) instead.

## What gets captured

Every AI call produces an `AICallRecord` with these fields:

| Field | Description | OTel attribute |
|-------|-------------|----------------|
| `provider` | `openai`, `anthropic`, `workers_ai`, etc. | `gen_ai.provider.name` |
| `model` | Server-returned model name (e.g. `gpt-4o-2024-08-06`) | `gen_ai.response.model` |
| `operation` | `chat`, `embedding`, `image`, `audio`, etc. | `gen_ai.operation.name` |
| `tokens.input` | Fresh input tokens (not cached) | `gen_ai.usage.input_tokens` |
| `tokens.output` | Generated output tokens | `gen_ai.usage.output_tokens` |
| `tokens.cachedInput` | Tokens served from prompt cache | `gen_ai.usage.cached_input_tokens` |
| `tokens.reasoning` | Reasoning tokens (o1/o3 series) | `gen_ai.usage.reasoning_tokens` |
| `tokens.cacheCreationInput` | Cache-write tokens (Anthropic) | `gen_ai.usage.cache_creation_input_tokens` |
| `latency.ttfb` | Time to first byte (ms) | `flarelog.ai.ttfb_ms` |
| `latency.total` | Total request duration (ms) | `flarelog.ai.total_ms` |
| `latency.streamChunks` | SSE chunks received (streams only) | `flarelog.ai.stream_chunks` |
| `latency.tokensPerSecond` | Output tokens/sec | `flarelog.ai.tokens_per_second` |
| `costUsd` | USD cost when priced in your app (`priceOverrides` or `pricing`); otherwise FlareLog prices the call on ingest | `flarelog.ai.cost_usd` |
| `costSource` | `override` when `costUsd` came from `priceOverrides` | `flarelog.ai.cost_source` |
| `costMultiplier` | `costMultiplier` from the config, when not 1 | `flarelog.ai.cost_multiplier` |
| `status` | HTTP status code | `flarelog.ai.status_code` |
| `requestId` | Provider-assigned request ID | `flarelog.ai.request_id` |
| `toolCalls` | Array of tool calls the model made | `flarelog.ai.tool_call_count` + `flarelog.ai.tool_call_names` |
| `errorType` | Structured error type (e.g. `rate_limit_exceeded`) | `flarelog.ai.error_type` |
| `streamed` | Whether the response was SSE-streamed | `flarelog.ai.streamed` |
| `userId` | End user / customer the call is billed to | `flarelog.ai.user_id`, `user.id` |
| `feature` | Product feature that made the call | `flarelog.ai.feature` |
| `plan` | Customer's subscription plan, for margin per customer | `flarelog.ai.plan` |
| `tags` | User-provided per-call tags | `flarelog.ai.tag.<key>` |

## Cost and margin per customer

Totals tell you what AI costs. Attribution tells you **who** and **what** is spending it, so you can spot the customer who costs more than they pay and the feature worth optimizing first. Every AI call can carry:

- `userId`: your end user, customer or tenant ID
- `feature`: the product feature that made the call
- `plan`: the customer's subscription plan, such as `free`, `pro` or `team`

The FlareLog dashboard breaks cost down by customer, feature and plan. Set each plan's monthly price once in the dashboard and it shows **margin per customer** (plan price minus AI cost), with no billing integration.

There are four ways to set them. When several apply, the first in this list wins.

**1. Wrapper options** on `wrap()`, `wrapWorkersAI().run()` and `withFlarelog()`:

```ts
await ai.run("@cf/meta/llama-3.1-8b-instruct", { prompt }, { userId: user.id, feature: "summarize" });
```

**2. Request headers** on the AI call. The SDK reads `x-flarelog-user-id`, `x-flarelog-feature` and `x-flarelog-plan`, then removes them before the request is sent, so the provider never sees them. This works in every runtime, Cloudflare Workers included, with no extra setup:

```ts
await openai.chat.completions.create(
  { model: "gpt-4o-mini", messages },
  { headers: {
      "x-flarelog-user-id": user.id,
      "x-flarelog-feature": "chat",
      "x-flarelog-plan": user.plan,
  } }
);
```

**3. `withAIContext()`** around a request handler. Every AI call inside inherits the attribution, and nested calls merge (an inner `feature` keeps the outer `userId`):

```ts
import { withAIContext } from "@flarelog/sdk";

app.post("/chat", (req, res) =>
  withAIContext({ userId: req.user.id, plan: req.user.plan, feature: "chat" }, async () => {
    res.json(await openai.chat.completions.create({ model: "gpt-4o-mini", messages }));
  })
);
```

The context survives `await` where an `AsyncLocalStorage` is available: Node.js 20.16+ / 22.3+, Vercel, Bun, Deno, and Workers with the `nodejs_compat` flag. Without it, it only covers synchronous code, so use the headers instead.

**4. A resolver** in the AI config, called for each AI call that none of the above attributed:

```ts
const logger = flarelog({
  apiKey: process.env.FLARELOG_API_KEY,
  ai: { attribution: () => ({ userId: getCurrentUserId() }) },
});
```

Values are trimmed and capped at 128 characters. Send an ID, not an email or name: attribution is shipped with every AI call record as `flarelog.ai.user_id`, `flarelog.ai.feature` and `flarelog.ai.plan` (plus `user.id` on the span).

## Configuration

You can pass AI config in two ways:

**Via the client constructor (recommended):**

```ts
const logger = flarelog({
  apiKey: process.env.FLARELOG_API_KEY,
  ai: {
    autoFetch: true,
    propagateTrace: true,
    captureSamples: false,
    maxPromptSampleChars: 500,
    priceOverrides: {
      "my-custom-model": { input: 1, output: 2 },
    },
    costMultiplier: 1.0,
    // pricing: computeCost, // from "@flarelog/sdk/ai/prices", only for non-FlareLog backends
    sampleRate: 1.0,
    shouldInstrument: (url, method) => !url.includes("/internal/"),
    extraProviderHosts: [
      { pattern: "api.together.xyz", provider: "openai" },
      { pattern: "api.groq.com", provider: "openai" },
      { pattern: /.*\.openrouter\.ai$/, provider: "openai" },
    ],
    attribution: () => ({ userId: getCurrentUserId() }),
  },
});
```

**Via `flarelogAI()`:**

```ts
flarelogAI(logger, {
  // Auto-patch global fetch(). Default: true.
  autoFetch: true,

  // Inject W3C traceparent on outgoing AI calls. Default: true.
  propagateTrace: true,

  // Capture truncated prompt/completion samples (privacy-sensitive). Default: false.
  captureSamples: false,
  maxPromptSampleChars: 500,

  // Your own prices for specific models (kept as-is by FlareLog).
  priceOverrides: {
    "my-custom-model": { input: 1, output: 2 },
  },

  // Multiplier applied to all costs (applied by FlareLog on ingest).
  costMultiplier: 1.0,

  // Sample rate for AI spans (independent of logger.sampleRate). Default: 1.0.
  sampleRate: 1.0,

  // Filter which requests to intercept.
  shouldInstrument: (url, method) => !url.includes("/internal/"),

  // Recognize OpenAI-compatible gateways.
  extraProviderHosts: [
    { pattern: "api.together.xyz", provider: "openai" },
    { pattern: "api.groq.com", provider: "openai" },
    { pattern: /.*\.openrouter\.ai$/, provider: "openai" },
  ],
});
```

## API reference

### `flarelogAI(logger, config?)`

Enable AI instrumentation. Returns a handle with a `dispose()` method. Also re-exported from `@flarelog/sdk` directly — no need for a separate import path.

```ts
import { flarelog, flarelogAI } from "@flarelog/sdk";

const logger = flarelog({ apiKey: process.env.FLARELOG_API_KEY });
const ai = flarelogAI(logger);
// ... later, if you need to remove instrumentation:
ai.dispose();
```

> **Tip:** If you used `ai: true` in the constructor instead, call `logger.disposeAI()` to remove instrumentation.

### `wrapClient(client)`

Re-route an AI SDK client's internal `fetch` through `globalThis.fetch`. Use when the client was constructed before `@flarelog/sdk` was imported (e.g. a `lib/openai.ts` module imported at entry-point top).

Works with the **OpenAI SDK** (`openai`), **Anthropic SDK** (`@anthropic-ai/sdk`), and any client that stores `fetch` as a public property. Also re-exported from `@flarelog/sdk`.

```ts
import OpenAI from "openai";
import Anthropic from "@anthropic-ai/sdk";
import { flarelog, flarelogAI, wrapClient } from "@flarelog/sdk";

const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

const logger = flarelog({ apiKey: process.env.FLARELOG_API_KEY, ai: true });
wrapClient(openai);
wrapClient(anthropic);
```

**Not needed** if the client is constructed after `@flarelog/sdk` is imported.

### `wrap(fn, opts)`

Explicit-wrap API — for when you don't want global fetch patching.

```ts
const result = await wrap(
  () => openai.chat.completions.create({ /* ... */ }),
  {
    logger,
    model: "gpt-4o",         // optional — used if response doesn't include it
    provider: "openai",      // optional, default: "generic"
    operation: "chat",       // optional, default: "chat"
    tags: { customer: "acme", route: "/chat" },
  }
);
```

### `wrapWorkersAI(binding, logger)`

Wrap a Cloudflare Workers AI binding so every `.run()` call is instrumented.

```ts
const ai = wrapWorkersAI(env.AI, logger);
const result = await ai.run("@cf/meta/llama-3.3-70b-instruct-fp8-fast", inputs, {
  gateway: { skipCache: true },
  tags: { route: "/summarize" },
});
```

### `withFlarelog(call, opts)`

Records a Vercel AI SDK call from the usage the AI SDK reports (AI SDK 4 and later). Use it when `ai: true` is off. While `ai: true` is on it records nothing, because the call is already recorded.

Pass the promise from `generateText` / `generateObject`, or the result of `streamText` / `streamObject`. It returns what it was given; a stream is recorded once it ends.

```ts
const { text } = await withFlarelog(
  generateText({ model: openai("gpt-4o"), prompt: "Hi" }),
  { logger, userId: user.id, feature: "summarize" }
);

const result = withFlarelog(streamText({ model: openai("gpt-4o"), prompt: "Hi" }), { logger });
return result.toTextStreamResponse();
```

### `instrumentFetch(logger, config?)` / `uninstrumentFetch()`

Lower-level: just the fetch patching, without the `flarelogAI` factory wrapper.

### Cost calculation (`@flarelog/sdk/ai/prices`)

The price table is an opt-in entry point, so apps that don't import it don't bundle it.

```ts
import { computeCost, formatCost, lookupPrice, PRICE_TABLE_UPDATED_AT } from "@flarelog/sdk/ai/prices";

const cost = computeCost("gpt-4o", "openai", { input: 1000, output: 500 }, "chat");
formatCost(cost); // "$0.0075"
lookupPrice("claude-3-5-sonnet", "anthropic"); // { input: 3, output: 15, ... }
```

The same names are still exported from `@flarelog/sdk/ai` for compatibility.

### SSE parser (escape hatch)

```ts
import { readSSEStream, parseSSEString, isStreamDone } from "@flarelog/sdk/ai";

// Walk a stream as it arrives
for await (const event of readSSEStream(response.body)) {
  if (isStreamDone(event)) break;
  const json = JSON.parse(event.data);
  // ...
}

// Parse a complete SSE string (e.g. from a buffered body)
const events = [...parseSSEString(sseString)];
```

## Provider matchers

Each provider has a `ProviderMatcher` that knows how to:
1. Recognize its API hostnames (`match`)
2. Extract the model name from the request body (`extractModel`)
3. Map URL paths to operation types (`extractOperation`)
4. Parse non-streaming JSON responses (`parseResponse`)
5. Parse individual SSE chunks (`parseStreamChunk`)
6. Map HTTP errors to structured error types (`parseError`)

You can import them directly to build custom instrumentation:

```ts
import { openaiMatcher, anthropicMatcher, genericMatcher } from "@flarelog/sdk/ai";

if (openaiMatcher.match(url, method)) {
  const operation = openaiMatcher.extractOperation(url);
  const parsed = openaiMatcher.parseResponse(body);
  // ...
}
```

## Adding a custom provider

If you're using a provider we don't support yet (e.g. a new AI gateway), you have three options:

1. **Quick:** Add it as an OpenAI-compatible host:
   ```ts
   const logger = flarelog({
     apiKey: process.env.FLARELOG_API_KEY,
     ai: {
       extraProviderHosts: [{ pattern: "api.your-gateway.com", provider: "openai" }],
     },
   });
   ```

2. **Custom:** Build a `ProviderMatcher` and use it with the lower-level `instrumentFetch`:
   ```ts
   import { instrumentFetch } from "@flarelog/sdk/ai";

   const myMatcher: ProviderMatcher = {
     name: "generic", // or a custom provider name
     match: (url) => url.includes("my-gateway.com"),
     extractModel: (body) => body?.model,
     extractOperation: () => "chat",
     parseResponse: (body) => ({ tokens: { input: body.usage.in, output: body.usage.out } }),
     parseStreamChunk: (chunk) => { /* ... */ },
   };
   ```

3. **Upstream:** Open a PR adding it to `src/ai/providers/` — most providers follow one of the existing patterns.

## Pricing

**FlareLog prices every AI call when it arrives**, from the model and token counts, with a table that is updated on the server. The SDK doesn't bundle prices (that keeps about 100 KB out of every app), and apps on an old SDK version never store stale prices: the call keeps the price that applied the day it was made.

**Your own rates** (negotiated prices, fine-tunes, private models) are applied in your app and marked so FlareLog keeps them:

```ts
const logger = flarelog({
  apiKey: process.env.FLARELOG_API_KEY,
  ai: {
    priceOverrides: {
      "gpt-4o": { input: 2.25, output: 9, cachedInput: 1.125 },
    },
  },
});
```

**A multiplier** for internal cost allocation is sent with each call and applied by FlareLog:

```ts
ai: { costMultiplier: 1.5 } // charge 150% to internal teams
```

**Sending to another OTLP backend?** Without FlareLog there is nothing to price the calls, so price them in your app with the opt-in table:

```ts
import { computeCost } from "@flarelog/sdk/ai/prices";

const logger = flarelog({ ai: { pricing: computeCost } });
```

`pricing` accepts any function `(model, provider, tokens, operation) => number | undefined`. It runs for calls `priceOverrides` doesn't cover; a throwing function is ignored.

## Privacy

By default, the SDK captures **only metadata** — token counts, latency, cost, model name, status code. It does **not** capture prompt or completion content.

To enable prompt/completion samples (e.g. for debugging):

```ts
const logger = flarelog({
  apiKey: process.env.FLARELOG_API_KEY,
  ai: {
    captureSamples: true,
    maxPromptSampleChars: 500, // first 500 chars of first user message + first completion
  },
});
```

Samples are attached as `flarelog.ai.prompt_sample` and `flarelog.ai.completion_sample` span attributes. They're subject to the same PII scrubbing as other metadata (via `scrubFields` in the logger config).

## Performance

The fetch interceptor adds <1ms overhead per AI call (measured on a 100-call benchmark). The hot path:

1. URL parse + hostname check — ~0.05ms
2. Body peek (clone + JSON parse) — ~0.3ms for typical chat bodies
3. Span creation — ~0.1ms
4. Response parsing (non-stream) — ~0.2ms
5. Cost calculation — ~0.01ms
6. Log emission — ~0.05ms

For streaming responses, the body is `tee()`'d once (zero-copy). The SSE parsing runs while the consumer reads the response — the caller's stream is never delayed — but the SDK **awaits** the telemetry parse before emitting the log, so token counts are complete by the time the log ships.

**When inactive** (before `flarelogAI()` or never called), the inert pre-wrapper adds ~2-5ns per fetch call — a single null check on a closure variable. The wrapper is non-async to avoid Promise allocation overhead.

## OTel semantic conventions

All span attributes follow the [OpenTelemetry GenAI semantic conventions](https://opentelemetry.io/docs/specs/semconv/gen-ai/) where they exist, so any OTLP-compatible backend (Grafana, Honeycomb, Datadog, Tempo) renders them natively.

FlareLog-specific attributes are prefixed with `flarelog.ai.*` and are what the FlareLog dashboard queries directly.

## Limitations

- **Browser-side calls** work but aren't a priority — most AI calls happen server-side. CORS and API-key exposure make browser-side calls an anti-pattern anyway.
- **Image generation** cost uses a per-image approximation stored in the `input` price field — the per-token model doesn't fit cleanly.
- **Audio transcription** has no token model at all; we capture the call as a span but don't compute cost.
- **Anthropic's batch API** (`/v1/messages/batches`) returns a batch ID, not the actual usage — usage arrives async via a separate webhook. We capture the batch submission but not the eventual usage (yet — planned for v2).
- **OpenAI Realtime API** (WebSocket) isn't supported — only HTTP fetch is intercepted. Planned.

## Roadmap

- [ ] Realtime API (WebSocket) instrumentation
- [ ] Anthropic batch API usage reconciliation (via webhook)
- [ ] Multi-turn conversation correlation (group calls by conversation ID)
- [ ] Cost budget alerts (per-route, per-customer)
- [x] Per-customer cost allocation (`userId` / `feature` attribution)
- [ ] Custom dashboards: top-100 prompts by cost, slowest completions, retry storms
- [ ] LangChain / LlamaIndex / Mastra instrumentation wrappers
- [ ] Auto-generated PRs from error traces (the "AI fixes it" loop)