---
title: Simulate monthly AI budgets per customer
description: Test monthly LLM spending limits against historical AI calls. See affected customers, the first blocked request and the cost of calls that would be blocked.
---

# Simulate monthly AI budgets per customer

Compare spending limits against historical AI calls. The simulator runs locally,
requires no API key, and never blocks a request. Try the included example from
the repository root after installing dependencies.

```sh
npm run build
node examples/ai-budgets.mjs
```

The example compares $10, $15 and $20 limits on fictional Pro customers.
Pass a path to a JSON file to replay your own data.

```sh
node examples/ai-budgets.mjs ./calls.json
```

The example uses the plan name `pro`. Change the plan key to match your data.
The simulator accepts a flat array, an AI API response with a `calls` array,
a project log export, or a response with a `logs` array. It reads timestamps
from `timestamp` or `_time` and decodes JSON strings in `metadata` and
`flarelog.ai.record`. The `ignoredRows` count includes unrelated logs and
unreadable rows. AI records missing a usable timestamp count under
`skipped.invalidTimestamp`.

The AI calls endpoint returns at most 200 recent calls. A preview from a
single response can miss earlier spending. Check the date range, retention
and export limits before treating a sample as a full month.

## Replay existing data

```ts
import { simulateAIBudgets } from "@flarelog/sdk";

const calls = [
  { userId: "acme", plan: "pro", feature: "research", timestamp: "2026-05-01T09:00:00Z", costUsd: 9 },
  { userId: "acme", plan: "pro", feature: "research", timestamp: "2026-05-03T09:00:00Z", costUsd: 7 },
  { userId: "acme", plan: "pro", feature: "chat", timestamp: "2026-05-04T09:00:00Z", costUsd: 4 },
];

const report = simulateAIBudgets(calls, {
  free: { monthlyUsd: 1 },
  pro: { monthlyUsd: 15 },
});

console.table(report.periods);
console.log(report.affectedCustomers, report.blockedCalls, report.blockedCostUsd); // 1 1 4
console.log(report.skipped);
```

The second call brings spending to $16. It finishes before the SDK knows its
price, so the first call that would be blocked is the $4 chat on May 4.
The $4 represents historical spend on those calls. Actual savings depend on
retries, user behavior and concurrent requests.

## Capture a local sample

The SDK normally sends token counts to FlareLog for pricing. For a local
preview of intercepted fetch calls, opt into the price table or supply your own
[`priceOverrides`](./index). Use the existing `beforeSend` hook to keep only
the fields needed for replay.

```ts
import {
  aiBudgetCallFromLog, flarelog, simulateAIBudgets, withAIContext,
  type AIBudgetCall,
} from "@flarelog/sdk";
import { computeCost } from "@flarelog/sdk/ai/prices";

const sample: AIBudgetCall[] = [];
const logger = flarelog({
  ai: { pricing: computeCost },
  beforeSend(entry) {
    const call = aiBudgetCallFromLog(entry);
    if (call && sample.length < 1000) sample.push(call);
    return entry; // Preserve normal logging.
  },
});

// Run your existing AI request handler with attribution.
await withAIContext({ userId: "acme", plan: "pro", feature: "chat" }, () => handleChat());
console.table(simulateAIBudgets(sample, { pro: { monthlyUsd: 15 } }).periods);
await logger.destroy();
```

This bounded sample lasts for one process. In production, replay a full month
of priced records from all instances. Include each call once and wait for
streams to finish. Sampling, log filters and incomplete streams can undercount
spend. Calls without a local price, including binding calls priced only on
ingest, require a priced export for complete coverage.

## Reading a report

- Supply completion times as Unix milliseconds or ISO timestamps with a timezone.
  Calls with identical times retain their input order. Input arrays stay unchanged.
- Each customer gets a separate allowance for each plan in each UTC calendar
  month. Switching back to a plan resumes that month's balance. A zero budget
  blocks the first call. Prices and limits use eight decimal places in USD.
- Each period includes total calls and spend, blocked calls and spend, and
  the first blocked time and feature when available. The report counts each
  affected customer once across all periods.
- Check `skipped` before comparing limits. The simulator checks for missing
  attribution, unconfigured plans, invalid times and unavailable prices in
  that order. It counts only the first problem for each excluded call.
  A known zero cost is valid. Excluded calls never contribute to totals.
