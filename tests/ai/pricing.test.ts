/**
 * The SDK no longer prices AI calls with a bundled table: FlareLog prices
 * them on ingest. It sends model + tokens, applies only the user's own
 * priceOverrides (marked so the server keeps them), reports a cost
 * multiplier, and prices locally only when given a `pricing` hook.
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { flarelog } from "../../src/factory";
import { flarelogAI, uninstrumentFetch, wrap, wrapWorkersAI } from "../../src/ai";
import { computeCost, PRICE_TABLE } from "../../src/ai/prices";
import { __setPassthroughFetch, __resetInterceptorState } from "../../src/ai/fetch-interceptor";
import { lookupOverride } from "../../src/ai/cost-math";
import type { FlareLog } from "../../src/client";
import type { AIInstrumentationConfig } from "../../src/ai";

type Entry = { metadata: Record<string, unknown> };

function setup(config: AIInstrumentationConfig = {}): { logger: FlareLog; entries: Entry[] } {
  __setPassthroughFetch(
    vi.fn().mockImplementation(async () =>
      new Response(JSON.stringify({ model: "gpt-4o-2024-08-06", usage: { prompt_tokens: 1000, completion_tokens: 500 } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    ) as unknown as typeof fetch
  );
  const entries: Entry[] = [];
  const logger = flarelog({ warnOnConsoleFallback: false });
  logger.info = (_m: string, metadata?: Record<string, unknown>) => void entries.push({ metadata: metadata ?? {} });
  flarelogAI(logger, config);
  return { logger, entries };
}

const call = () =>
  fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    body: JSON.stringify({ model: "gpt-4o", messages: [] }),
  });

function only(entries: Entry[]): { meta: Record<string, unknown>; record: Record<string, unknown> } {
  const ai = entries.filter((e) => e.metadata["flarelog.kind"] === "ai_call");
  expect(ai).toHaveLength(1);
  return { meta: ai[0].metadata, record: ai[0].metadata["flarelog.ai.record"] as Record<string, unknown> };
}

afterEach(() => {
  uninstrumentFetch();
  __resetInterceptorState();
  vi.restoreAllMocks();
});

describe("AI call pricing", () => {
  it("sends model and tokens but no cost by default", async () => {
    const { entries } = setup();
    await call();
    const { meta, record } = only(entries);
    expect(record.tokens).toEqual({ input: 1000, output: 500 });
    expect(record.model).toBe("gpt-4o-2024-08-06");
    expect(record.costUsd).toBeUndefined();
    expect("flarelog.ai.cost_usd" in meta).toBe(false);
    expect("flarelog.ai.cost_source" in meta).toBe(false);
  });

  it("prices with the user's override, keyed by the requested model, and marks it", async () => {
    const { entries } = setup({ priceOverrides: { "GPT-4o": { input: 1, output: 2 } }, costMultiplier: 2 });
    await call();
    const { meta, record } = only(entries);
    expect(record.costUsd).toBeCloseTo(((1000 * 1 + 500 * 2) / 1e6) * 2, 10);
    expect(meta["flarelog.ai.cost_source"]).toBe("override");
    expect(meta["flarelog.ai.cost_multiplier"]).toBe(2);
  });

  it("reports the multiplier for the server when no override applies", async () => {
    const { entries } = setup({ costMultiplier: 1.5, priceOverrides: { "other-model": { input: 1, output: 1 } } });
    await call();
    const { meta, record } = only(entries);
    expect(record.costUsd).toBeUndefined();
    expect(meta["flarelog.ai.cost_multiplier"]).toBe(1.5);
    expect("flarelog.ai.cost_source" in meta).toBe(false);
  });

  it("prices locally with the opt-in table via `pricing`", async () => {
    const { entries } = setup({ pricing: computeCost });
    await call();
    const { meta, record } = only(entries);
    const expected = computeCost("gpt-4o", "openai", { input: 1000, output: 500 }, "chat");
    expect(record.costUsd).toBe(expected);
    expect(meta["flarelog.ai.cost_usd"]).toBe(expected);
    expect("flarelog.ai.cost_source" in meta).toBe(false);
  });

  it("ignores a throwing pricing hook", async () => {
    const { entries } = setup({
      pricing: () => {
        throw new Error("boom");
      },
    });
    const res = await call();
    expect(res.status).toBe(200);
    expect(only(entries).record.costUsd).toBeUndefined();
  });

  it("wrap() and wrapWorkersAI() send tokens without a cost", async () => {
    const { logger, entries } = setup();
    await wrap(async () => ({ model: "gpt-4o", usage: { prompt_tokens: 3, completion_tokens: 2 } }), { logger, provider: "openai" });
    await wrapWorkersAI({ run: async () => ({ usage: { prompt_tokens: 3, completion_tokens: 2 } }) }, logger).run(
      "@cf/meta/llama-3.1-8b-instruct",
      { prompt: "hi" }
    );
    const records = entries
      .filter((e) => e.metadata["flarelog.kind"] === "ai_call")
      .map((e) => e.metadata["flarelog.ai.record"] as Record<string, unknown>);
    expect(records).toHaveLength(2);
    for (const r of records) {
      expect(r.costUsd).toBeUndefined();
      expect(r.tokens).toMatchObject({ input: 3, output: 2 });
    }
  });
});

describe("lookupOverride", () => {
  it("matches case-insensitively, with or without a provider prefix, and never the bundled table", () => {
    const o = { "gpt-4o": { input: 1, output: 1 } };
    expect(lookupOverride("GPT-4o", o)).toBe(o["gpt-4o"]);
    expect(lookupOverride("openai/gpt-4o", o)).toBe(o["gpt-4o"]);
    expect(lookupOverride("gpt-4o-mini", o)).toBeUndefined();
    expect(lookupOverride("gpt-4o", undefined)).toBeUndefined();
    expect(PRICE_TABLE["gpt-4o"]).toBeDefined();
  });
});
