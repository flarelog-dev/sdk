---
title: AI agent spending limits and tool loop detection
description: Set per-run LLM cost and request limits in TypeScript. Stop repeated tool calls and retry loops with an offline demo and an OpenAI client example.
---

# Limit AI agent spending and stop tool loops

Limit one agent's model requests, retries and repeated tool invocations.
The guard lives in memory. Create a fresh guard for each run and share it
across the clients that participate in that run.

Try two local examples with fictional prices and no provider key.

```sh
npm run build
node examples/ai-run-guard.mjs
```

The demo allows two model requests costing $0.02 each and blocks the third.
A second guard stops a tool from searching the same page a third time.

## Connect your model client

```ts
import OpenAI from "openai";
import { createAIRunGuard, flarelog } from "@flarelog/sdk";
import { computeCost } from "@flarelog/sdk/ai/prices";

const logger = flarelog({});

async function summarize(text: string) {
  const run = createAIRunGuard(logger, {
    maxCalls: 8,
    maxCostUsd: 0.50,
    pricing: computeCost,
  });
  const client = new OpenAI({ fetch: run.fetch, maxRetries: 0 });
  try {
    return await client.responses.create({ model: "gpt-4o-mini", input: text });
  } finally {
    await run.settled();
    console.log(run.snapshot());
  }
}
```

Use `run.fetch` directly or pass it to a client that supports custom fetch.
Only calls through that function count. The guard works without `ai: true`
and instruments each request once even when global instrumentation is active.
Pass pricing and provider settings directly to the guard. Its accounting
is independent of log sampling. Keep ordinary HTTP traffic and calls through
non-fetch bindings such as Workers AI outside this function.

## Stop repeated tool calls

Call `checkTool` immediately before executing a tool. The app supplies a stable,
non-sensitive key for the input and current progress. For example, include a
page number so that each new page resets the streak.

```ts
const run = createAIRunGuard(logger, {
  maxCalls: 20,
  maxConsecutiveFailures: 3,
  maxRepeatedToolCalls: 2,
});

function searchPage(queryId: string, page: number) {
  run.checkTool("search", JSON.stringify([queryId, page]));
  return search(queryId, page);
}
```

The third consecutive matching name and key throws before the tool executes.
Changing either resets the streak. This check is explicit because the SDK
does not collect raw tool arguments or know whether a tool made progress.
The guard retains only the latest name and key in memory and omits both from
the snapshot.

## Limits and errors

- `maxCalls` is required. Each attempt, including a retry, uses one slot
  before the request starts. Concurrent attempts cannot exceed the call limit.
- `maxConsecutiveFailures` counts HTTP errors, network exceptions and
  interrupted streams in completion order. Success resets the streak.
- `maxCostUsd` compares completed spend against the threshold. A request can
  cross it. The guard blocks subsequent requests and does not cancel work
  already in progress. Zero blocks the first request. Positive limits require
  `pricing` or `priceOverrides`. Local pricing is an estimate.
- With a dollar limit, wait for each request and consume its stream before
  the next call. Use `await run.settled()` to wait for current telemetry.
  A concurrent attempt rejects with `pending_cost` without using a slot.
  Missing prices, missing stream usage and failed requests without a known
  cost stop further spending with `unpriced`. For OpenAI Chat Completions,
  [request usage when streaming](./streaming-tokens).
- Blocked fetches reject with `AIRunLimitError`. Its `reason` is `max_calls`,
  `max_cost`, `failures`, `tool_loop`, `unpriced` or `pending_cost`.
  Only `pending_cost` is temporary. Client libraries may wrap fetch errors
  or retry automatically. Disable retries if the agent handles them.
- `run.snapshot()` reports attempted calls, known spend, unpriced calls,
  consecutive failures, pending calls and the current stop reason. Separate
  processes and runs have independent counters. For a monthly view,
  [replay historical calls](./budget-simulation).
