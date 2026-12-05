/**
 * withFlarelog() and createFlarelogAI() against the result shapes of the
 * Vercel AI SDK: 5+ (`inputTokens`, `totalUsage`, `response.modelId`,
 * stream results whose values are promises) and 4 (`promptTokens`).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { flarelog } from "../../src/factory";
import { flarelogAI, uninstrumentFetch, withFlarelog, createFlarelogAI } from "../../src/ai";
import { tokensFromUsage } from "../../src/ai/providers/vercel-ai-sdk";
import { __resetInterceptorState } from "../../src/ai/fetch-interceptor";
import type { FlareLog } from "../../src/client";

/** A generateText result as AI SDK 7 returns it (usage copied from a real call). */
function generateResult(overrides: Record<string, unknown> = {}) {
  const usage = {
    inputTokens: 11,
    inputTokenDetails: { noCacheTokens: 11, cacheReadTokens: 0 },
    outputTokens: 7,
    outputTokenDetails: { textTokens: 7, reasoningTokens: 0 },
    totalTokens: 18,
  };
  return {
    text: "Hi",
    usage,
    totalUsage: usage,
    response: { id: "resp_1", modelId: "gpt-4o-mini-2024-07-18" },
    providerMetadata: { openai: { responseId: "resp_1" } },
    ...overrides,
  };
}

/** A streamText-like result: returned synchronously, values settle when the stream ends. */
function streamResult(usage: Record<string, unknown>, modelId = "claude-haiku-4-5") {
  let finish!: () => void;
  const ended = new Promise<void>((r) => (finish = r));
  return {
    result: {
      textStream: "the stream",
      totalUsage: ended.then(() => usage),
      usage: ended.then(() => usage),
      response: ended.then(() => ({ modelId })),
      providerMetadata: ended.then(() => ({ anthropic: {} })),
    },
    finish,
  };
}

describe("withFlarelog", () => {
  let logger: FlareLog;
  let records: Array<Record<string, unknown>>;
  let errors: number;

  beforeEach(() => {
    records = [];
    errors = 0;
    logger = flarelog({ warnOnConsoleFallback: false });
    logger.info = (_m: string, meta?: Record<string, unknown>) => {
      if (meta?.["flarelog.kind"] === "ai_call") records.push(meta["flarelog.ai.record"] as Record<string, unknown>);
    };
    logger.error = () => {
      errors++;
    };
  });

  afterEach(() => {
    uninstrumentFetch();
    __resetInterceptorState();
    vi.restoreAllMocks();
  });

  it("records model, provider and tokens from an AI SDK 5+ generateText result", async () => {
    const result = await withFlarelog(Promise.resolve(generateResult()), { logger, userId: "cust_1" });
    expect(result.text).toBe("Hi");
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      provider: "openai",
      model: "gpt-4o-mini-2024-07-18",
      tokens: { input: 11, output: 7, cachedInput: 0, reasoning: 0 },
      userId: "cust_1",
    });
  });

  it("uses totalUsage, which covers every step of a multi-step call", async () => {
    const usage = { inputTokens: 5, outputTokens: 2 };
    const totalUsage = { inputTokens: 30, outputTokens: 9 };
    await withFlarelog(Promise.resolve(generateResult({ usage, totalUsage })), { logger });
    expect(records[0].tokens).toEqual({ input: 30, output: 9 });
  });

  it("still reads AI SDK 4 results", async () => {
    await withFlarelog(
      Promise.resolve({ usage: { promptTokens: 12, completionTokens: 3 }, model: { id: "openai.gpt-4o" } }),
      { logger }
    );
    expect(records[0]).toMatchObject({ provider: "openai", model: "openai.gpt-4o", tokens: { input: 12, output: 3 } });
  });

  it("returns a streamText result right away and records it when the stream ends", async () => {
    const { result, finish } = streamResult({
      inputTokens: 150,
      inputTokenDetails: { noCacheTokens: 20, cacheReadTokens: 100, cacheWriteTokens: 30 },
      outputTokens: 8,
    });
    const returned = withFlarelog(result, { logger });
    expect(returned).toBe(result);
    await new Promise((r) => setTimeout(r, 10));
    expect(records).toHaveLength(0);

    finish();
    await new Promise((r) => setTimeout(r, 10));
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      provider: "anthropic",
      model: "claude-haiku-4-5",
      streamed: true,
      // Anthropic input is priced as fresh tokens only, so cache reads and writes are split out.
      tokens: { input: 20, output: 8, cachedInput: 100, cacheCreationInput: 30 },
    });
  });

  it("records a failed call and rethrows", async () => {
    await expect(withFlarelog(Promise.reject(new Error("rate limited")), { logger })).rejects.toThrow("rate limited");
    expect(errors).toBe(1);
  });

  it("records a failed stream without an unhandled rejection", async () => {
    const failing = { totalUsage: Promise.reject(new Error("stream broke")), textStream: "x" };
    withFlarelog(failing, { logger });
    await new Promise((r) => setTimeout(r, 10));
    expect(errors).toBe(1);
  });

  it("records nothing when ai: true already records the request", async () => {
    flarelogAI(logger);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const promise = Promise.resolve(generateResult());
    expect(withFlarelog(promise, { logger, userId: "cust_1" })).toBe(promise);
    await promise;
    expect(records).toHaveLength(0);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("leaves values that aren't AI SDK results alone", () => {
    const value = { foo: 1 };
    expect(withFlarelog(value as never, { logger })).toBe(value);
  });
});

describe("createFlarelogAI", () => {
  it("keeps streamText synchronous", () => {
    const logger = flarelog({ warnOnConsoleFallback: false });
    logger.info = () => {};
    const { result } = streamResult({ inputTokens: 1, outputTokens: 1 });
    const ai = createFlarelogAI(logger, {
      streamText: () => result,
      generateText: async () => generateResult(),
      other: 42,
    });
    expect((ai.streamText as () => unknown)()).toBe(result);
    expect(ai.other).toBe(42);
  });
});

describe("tokensFromUsage", () => {
  it("keeps OpenAI-style counters inclusive", () => {
    expect(
      tokensFromUsage(
        { inputTokens: 100, inputTokenDetails: { cacheReadTokens: 60 }, outputTokens: 50, outputTokenDetails: { reasoningTokens: 20 } },
        "openai"
      )
    ).toEqual({ input: 100, output: 50, cachedInput: 60, reasoning: 20 });
  });

  it("reads AI SDK 5 cache and reasoning fields", () => {
    expect(tokensFromUsage({ inputTokens: 10, outputTokens: 4, cachedInputTokens: 6, reasoningTokens: 1 }, "openai")).toEqual({
      input: 10,
      output: 4,
      cachedInput: 6,
      reasoning: 1,
    });
  });

  it("returns nothing for missing usage", () => {
    expect(tokensFromUsage(undefined, "openai")).toEqual({});
  });
});
