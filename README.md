# FlareLog SDK — AI agent spending limits and LLM cost tracking

**Stop runaway AI agents and see what each customer costs you.** Set a spending limit per run, catch repeated tool calls, and preview monthly budgets against historical usage. FlareLog works in your JavaScript or TypeScript app with zero runtime dependencies and no AI proxy.

[![npm version](https://img.shields.io/npm/v/@flarelog/sdk)](https://www.npmjs.com/package/@flarelog/sdk)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENCE.md)

[Agent limits](#limit-ai-agent-spending) · [Tool loops](#stop-repeated-tool-calls) · [Monthly budgets](#simulate-monthly-ai-budgets) · [Cost per customer](#track-llm-cost-per-customer) · [Logs and traces](#logs-errors-and-traces) · [Documentation](https://docs.flarelog.dev)

## Try it without an API key

The [offline demo](examples/ai-run-guard.mjs) uses two fictional $0.02 requests. Once the run reaches $0.04, the guard blocks the third request. A second example stops an agent from searching the same page a third time.

> `createAIRunGuard` and `simulateAIBudgets` require `@flarelog/sdk` v2.16.0 or later. Run the offline demo from the repository root.

```sh
npm ci
npm run build
node examples/ai-run-guard.mjs
```

## Limit AI agent spending

Create a guard for each agent run and pass `run.fetch` to your model client. This OpenAI example allows up to 20 requests and stops sending requests once the run has spent an estimated $0.50.

```ts
import OpenAI from "openai";
import { createAIRunGuard, flarelog } from "@flarelog/sdk";
import { computeCost } from "@flarelog/sdk/ai/prices";

const logger = flarelog({});

function startAgentRun() {
  const run = createAIRunGuard(logger, {
    maxCalls: 20,
    maxCostUsd: 0.50,
    pricing: computeCost,
    maxRepeatedToolCalls: 2,
  });
  const client = new OpenAI({ fetch: run.fetch, maxRetries: 0 });
  return { client, run };
}
```

Only requests through `run.fetch` count. Each attempt uses a slot before dispatch. **The dollar limit stops the next request.** A single request can cross the threshold because the provider reports usage after generation.

With a dollar limit, send one request at a time. Finish reading streams and call `await run.settled()` before starting another request. If a call can't be priced, the guard blocks further spending. Inspect `run.snapshot()` for the cost and stop reason.

## Stop repeated tool calls

Call `run.checkTool` before executing a tool. Give it a non-sensitive key that changes when the agent makes progress. With the settings above, the third consecutive search for the same page throws `AIRunLimitError` before the search runs.

```ts
const { run } = startAgentRun();

function searchPage(queryId: string, page: number) {
  run.checkTool("search", JSON.stringify([queryId, page]));
  return search(queryId, page); // Your existing search function
}
```

[See retry limits, streaming behavior and error handling](docs/ai-observability/run-guard.md).

## Simulate monthly AI budgets

Would a $15 monthly limit disrupt your Pro customers? Replay historical calls locally to find the first affected request and the cost of the calls that would have been blocked. The simulation leaves live traffic unchanged.

```ts
import { simulateAIBudgets } from "@flarelog/sdk";

const preview = simulateAIBudgets([
  { timestamp: "2026-05-01T08:00:00Z", userId: "acme", plan: "pro", costUsd: 15 },
  { timestamp: "2026-05-02T10:00:00Z", userId: "acme", plan: "pro", costUsd: 2 },
], { pro: { monthlyUsd: 15 } });

console.log(preview.affectedCustomers); // 1
console.log(preview.blockedCostUsd);    // 2
```

Run `node examples/ai-budgets.mjs` to compare three limits. [Learn how to replay FlareLog exports](docs/ai-observability/budget-simulation.md) and check for missing prices or incomplete history.

## Track LLM cost per customer

Install the SDK in your app.

```sh
npm install @flarelog/sdk
```

Enable AI observability at server startup and tag requests with a customer, feature and subscription plan. Set `FLARELOG_API_KEY` to send data to the [FlareLog dashboard](https://flarelog.dev/ai-observability). Enter each plan's monthly price there to compare customer revenue with AI spending.

```ts
import { flarelog, withAIContext } from "@flarelog/sdk";

const logger = flarelog({
  apiKey: process.env.FLARELOG_API_KEY,
  ai: true,
});

await withAIContext(
  { userId: user.id, plan: user.plan, feature: "chat" },
  () => handleChat(req),
);
```

`ai: true` tracks supported fetch calls, including OpenAI, Anthropic and direct providers used by the Vercel AI SDK. It records token usage, latency and errors. FlareLog prices calls on ingestion. Prompt and completion samples are off by default. Enable a run guard separately to enforce limits.

If your runtime lacks async context support, pass attribution headers on an intercepted call. The interceptor removes these headers before sending the request.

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

- **Cloudflare Workers AI** uses a binding. Use [`wrapWorkersAI`](docs/ai-observability/index.md) to record binding calls. The fetch guard covers HTTP calls only.
- **Streaming OpenAI Chat Completions** need `stream_options: { include_usage: true }` to [report token usage](docs/ai-observability/streaming-tokens.md).
- **Custom pricing** is available through `priceOverrides` or the optional `pricing: computeCost` hook. The [AI observability guide](docs/ai-observability/index.md) covers these options and manual instrumentation with `flarelogAI`.

## Logs, errors and traces

Use FlareLog on Cloudflare Workers, Vercel, Node.js or the browser. The SDK supports structured logging, error capture, W3C trace propagation and OpenTelemetry export to FlareLog or an [OTLP backend](docs/otel-integration/overview.md).

```ts
import { flarelog } from "@flarelog/sdk";

const logger = flarelog({});
logger.info("Server started"); // Logs to the console when no backend is configured
```

[Installation](docs/getting-started/installation.md) · [Framework integrations](docs/getting-started/choosing-integration.md) · [Runtime behavior](SECURITY.md#what-the-published-package-does-at-runtime)

## License

[MIT](LICENCE.md)
