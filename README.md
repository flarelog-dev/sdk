# @flarelog/sdk

**Zero-dependency observability for any JavaScript runtime.**

Ships logs, errors, and W3C-propagated traces from Cloudflare Workers, Vercel, Node.js, or the browser to FlareLog or any OTLP backend. One SDK, every platform.

[![npm version](https://img.shields.io/npm/v/@flarelog/sdk)](https://www.npmjs.com/package/@flarelog/sdk)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

---

## Documentation

**[docs.flarelog.dev](https://docs.flarelog.dev)**

Complete documentation with installation guides, API reference, framework integrations, and platform-specific setup.

---

## Quick Start

```bash
npm install @flarelog/sdk
```

```typescript
import { flarelog } from "@flarelog/sdk";

const logger = flarelog({});
logger.info("Hello!");  // → console (zero config)
```

Add your API key to ship to the dashboard:

```bash
FLARELOG_API_KEY=fl_your_key
```

---

## AI Inference Observability

Zero-config instrumentation for OpenAI, Anthropic, Cloudflare Workers AI,
Vercel AI SDK, and any OpenAI-compatible gateway. Captures tokens, latency,
tool calls, and errors; FlareLog prices each call in USD when it arrives, so
the SDK ships no price table and old installs never report stale prices.
Viewable in the [AI observability dashboard](https://flarelog.dev/ai-observability).

```typescript
import { flarelog } from "@flarelog/sdk";

const logger = flarelog({
  apiKey: process.env.FLARELOG_API_KEY,
  ai: true, // one flag — every fetch() to OpenAI/Anthropic/etc. is captured
});
```

Need fine-grained control? Pass a config object instead:

```typescript
const logger = flarelog({
  apiKey: process.env.FLARELOG_API_KEY,
  ai: {
    captureSamples: true,
    priceOverrides: { "gpt-4o": { input: 2.5, output: 10 } },
  },
});
```

Sending to another OTLP backend instead of FlareLog? Price calls in your app
with the opt-in table: `import { computeCost } from "@flarelog/sdk/ai/prices"`
and pass `ai: { pricing: computeCost }`.

You can also use `flarelogAI` directly (re-exported from the main package):

```typescript
import { flarelog, flarelogAI } from "@flarelog/sdk";

const logger = flarelog({ apiKey: process.env.FLARELOG_API_KEY });
const handle = flarelogAI(logger);
// handle.dispose() to remove instrumentation later
```

Streaming OpenAI calls capture tokens when you enable usage reporting (Anthropic
and Workers AI capture usage automatically):

```typescript
await fetch("https://api.openai.com/v1/chat/completions", {
  method: "POST",
  headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
  body: JSON.stringify({
    model: "gpt-4o",
    stream: true,
    stream_options: { include_usage: true }, // ← required for streaming token capture
    messages: [{ role: "user", content: "Hello" }],
  }),
});
```

### Cost and margin per customer

Find out which customer and which feature is spending your AI budget, and
which customers cost more than they pay. Tag a call with headers (stripped
before the request leaves, works on every runtime):

```typescript
await openai.chat.completions.create(
  { model: "gpt-4o-mini", messages },
  { headers: {
      "x-flarelog-user-id": user.id,
      "x-flarelog-feature": "chat",
      "x-flarelog-plan": user.plan,   // set plan prices once in the dashboard
  } }
);
```

Or wrap a whole request handler:

```typescript
import { withAIContext } from "@flarelog/sdk";

await withAIContext({ userId: user.id, plan: user.plan, feature: "chat" }, () => handleChat(req));
```

See the [AI Observability guide](docs/ai-observability/) for the full docs.

---

## Features

- **Zero dependencies** — no install scripts, no `eval`; see [what the package does at runtime](SECURITY.md#what-the-published-package-does-at-runtime)
- **Any JavaScript runtime** — Cloudflare Workers, Vercel, Node.js, browsers
- **W3C trace propagation** — distributed tracing across services
- **Auto-detection** — environment, release, platform
- **OTLP-compatible** — ships to Grafana, Honeycomb, Datadog, or any OTLP backend
- **AI inference observability** — zero-config token, cost, and latency tracking for OpenAI, Anthropic, Workers AI, Vercel AI SDK, and any OpenAI-compatible gateway
- **AI cost and margin per customer** — attribute every AI call to a customer, a feature and a plan

---

## License

MIT