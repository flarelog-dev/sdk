import { afterEach, describe, expect, it, vi } from "vitest";
import { aiBudgetCallFromLog, flarelog, simulateAIBudgets, withAIContext } from "../../src";
import type { AIBudgetCall } from "../../src/ai";
import { __resetInterceptorState, __setPassthroughFetch } from "../../src/ai/fetch-interceptor";

const budgets = { pro: { monthlyUsd: 1 } };
const first = Date.UTC(2026, 0, 1);
const call = (costUsd: number, timestamp: number | string = first): AIBudgetCall =>
  ({ userId: "acme", plan: "pro", costUsd, timestamp });

describe("simulateAIBudgets", () => {
  it("accepts the AI calls endpoint response in newest-first order", () => {
    const report = simulateAIBudgets({
      count: 2, limit: 200, calls: [
        { timestamp: first + 1, record: { userId: "acme", plan: "pro", feature: "chat", costUsd: 2 } },
        { timestamp: first, record: JSON.stringify({ userId: "acme", plan: "pro", costUsd: 1 }) },
      ],
    }, budgets);
    expect(report).toMatchObject({
      calls: 2, costUsd: 3, blockedCostUsd: 2, ignoredRows: 0,
      periods: [{ firstBlockedFeature: "chat" }],
    });
  });

  it("reads JSON export rows, nested JSON records and flat metadata without inventing timestamps", () => {
    const fields = { "flarelog.kind": "ai_call", "flarelog.ai.user_id": "acme", "flarelog.ai.plan": "pro" };
    const logs = [
      { _time: "2026-01-01T00:00:00Z", metadata: JSON.stringify({
        ...fields, "flarelog.ai.record": JSON.stringify({ costUsd: 1 }), "flarelog.ai.cost_usd": 2,
      }) },
      { timestamp: first + 1, metadata: { ...fields, "flarelog.ai.cost_usd": 0.25 } },
      { timestamp: first + 2, metadata: { ...fields, "flarelog.ai.cost_usd": 0 } },
      { metadata: fields },
      { timestamp: first, metadata: { "flarelog.kind": "regular_log" } },
      { timestamp: first, metadata: "{" },
    ];
    const report = simulateAIBudgets(logs, budgets);
    expect(report).toEqual(simulateAIBudgets({ logs }, budgets));
    expect(report).toMatchObject({
      calls: 3, costUsd: 1.25, blockedCalls: 2, blockedCostUsd: 0.25,
      ignoredRows: 2, skipped: { invalidTimestamp: 1, unpriced: 0 },
    });
  });

  it("replays a copy in completion order, leaving the crossing call alone", () => {
    const calls = Object.freeze([
      { ...call(0.5, first + 2), feature: "search" },
      call(0.8),
      call(0.4, first + 1),
    ]);
    const report = simulateAIBudgets(calls, budgets);
    expect(report).toMatchObject({
      calls: 3, costUsd: 1.7, blockedCalls: 1, blockedCostUsd: 0.5, affectedCustomers: 1,
      periods: [{
        userId: "acme", plan: "pro", month: "2026-01", monthlyUsd: 1, calls: 3,
        costUsd: 1.7, blockedCalls: 1, blockedCostUsd: 0.5,
        firstBlockedAt: "2026-01-01T00:00:00.002Z", firstBlockedFeature: "search",
      }],
    });
    expect(simulateAIBudgets(calls, { pro: { monthlyUsd: 2 } }).blockedCalls).toBe(0);
    expect(calls[0].timestamp).toBe(first + 2);
  });

  it("handles exact decimal thresholds and preserves input order for ties", () => {
    const calls = [...Array.from({ length: 10 }, () => call(0.1)), call(0.00000001)];
    expect(simulateAIBudgets(calls, budgets)).toMatchObject({
      costUsd: 1.00000001, blockedCostUsd: 0.00000001, blockedCalls: 1,
    });
  });

  it("isolates customers, plans and UTC months and counts each affected customer once", () => {
    const feb = "2026-01-31T23:30:00-01:00";
    const report = simulateAIBudgets([
      call(1), call(2), { ...call(1), userId: "birch" },
      { ...call(2), plan: "team" }, call(1, feb), call(3, feb),
    ], { ...budgets, team: { monthlyUsd: 2 } });
    expect(report).toMatchObject({ affectedCustomers: 1, blockedCalls: 2, blockedCostUsd: 5 });
    expect(report.periods.map(p => [p.month, p.blockedCalls])).toEqual([
      ["2026-01", 1], ["2026-01", 0], ["2026-01", 0], ["2026-02", 1],
    ]);
  });

  it("keeps zero price distinct from unknown price and accepts a zero budget", () => {
    const report = simulateAIBudgets([
      call(0), call(0.25), { ...call(1), costUsd: undefined }, call(NaN), call(-1),
      { ...call(1), userId: " " }, { ...call(1), plan: undefined }, { ...call(1), plan: "constructor" },
      call(1, "invalid"), call(1, "2026-01-01T00:00:00"), call(1, Infinity),
    ], { pro: { monthlyUsd: 0 } });
    expect(report).toMatchObject({
      calls: 2, blockedCalls: 2, blockedCostUsd: 0.25,
      skipped: { unattributed: 2, unpriced: 3, unconfiguredPlan: 1, invalidTimestamp: 3 },
    });
  });

  it.each([-1, Infinity, NaN, 1e-12, 1e10])("rejects invalid budget %s even without data", monthlyUsd => {
    expect(() => simulateAIBudgets([], { pro: { monthlyUsd } })).toThrow(RangeError);
  });

  it("does not silently round an unsafe total", () => {
    expect(() => simulateAIBudgets([call(5e7), call(5e7)], budgets)).toThrow(RangeError);
  });
});

describe("aiBudgetCallFromLog", () => {
  afterEach(() => __resetInterceptorState());

  it("selects only budget fields and ignores non-AI logs", () => {
    const entry = { message: "private", level: "INFO" as const };
    expect(aiBudgetCallFromLog(entry)).toBeUndefined();
    const row = aiBudgetCallFromLog({
      ...entry, timestamp: "2026-01-01T00:00:00Z",
      metadata: { "flarelog.kind": "ai_call", "flarelog.ai.record": { ...call(1), tags: { private: true } } },
    });
    expect(row).toEqual(call(1, "2026-01-01T00:00:00Z"));
  });

  it("replays real beforeSend records without blocking upstream requests", async () => {
    const upstream = vi.fn(async () => Response.json({
      model: "demo", usage: { prompt_tokens: 1000, completion_tokens: 0 },
    }));
    __setPassthroughFetch(upstream);
    const calls: AIBudgetCall[] = [];
    const logger = flarelog({
      warnOnConsoleFallback: false,
      ai: { priceOverrides: { demo: { input: 1000, output: 0 } } },
      beforeSend(entry) {
        const row = aiBudgetCallFromLog(entry);
        if (row) calls.push(row);
        return false;
      },
    });
    try {
      for (let i = 0; i < 2; i++) {
        const response = await withAIContext({ userId: "acme", plan: "pro", feature: "chat" }, () =>
          fetch("https://api.openai.com/v1/chat/completions", {
            method: "POST", body: JSON.stringify({ model: "demo", messages: [] }),
          })
        );
        expect(response.ok).toBe(true);
      }
      expect(upstream).toHaveBeenCalledTimes(2);
      expect(simulateAIBudgets(calls, budgets)).toMatchObject({
        calls: 2, blockedCalls: 1, blockedCostUsd: 1, periods: [{ firstBlockedFeature: "chat" }],
      });
    } finally {
      await logger.destroy();
    }
  });
});
