import { afterEach, describe, expect, it, vi } from "vitest";
import { AIRunLimitError, createAIRunGuard, flarelog } from "../../src";
import { __resetInterceptorState, __setPassthroughFetch } from "../../src/ai/fetch-interceptor";
import type { AIRunOptions } from "../../src/ai";
import type { FlareLog } from "../../src/client";

const url = "https://api.openai.com/v1/chat/completions";
const request = { method: "POST", body: JSON.stringify({ model: "demo", messages: [] }) };
const ok = () => Response.json({ model: "demo", usage: { prompt_tokens: 100, completion_tokens: 0 } });
const prices = { demo: { input: 1000, output: 0 } };
const loggers: FlareLog[] = [];

function setup(global = false) {
  const upstream = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => ok());
  __setPassthroughFetch(upstream);
  const records: any[] = [];
  const logger = flarelog({
    ai: global, transports: [{ type: "console" }],
    autoCapture: { console: false, globalErrors: false, rejections: false },
    beforeSend(entry) {
      if (entry.metadata?.["flarelog.kind"] === "ai_call") records.push(entry.metadata["flarelog.ai.record"]);
      return false;
    },
  });
  loggers.push(logger);
  return { logger, upstream, records };
}

afterEach(async () => {
  for (const logger of loggers.splice(0)) await logger.destroy();
  __resetInterceptorState();
});

describe("createAIRunGuard", () => {
  it("rejects excess attempts before dispatch and isolates parallel runs", async () => {
    const { logger, upstream } = setup();
    const one = createAIRunGuard(logger, { maxCalls: 1 });
    const two = createAIRunGuard(logger, { maxCalls: 1 });
    const results = await Promise.allSettled([one.fetch(url, request), one.fetch(url, request), two.fetch(url, request)]);
    expect(results.map(r => r.status)).toEqual(["fulfilled", "rejected", "fulfilled"]);
    expect(results[1]).toMatchObject({ reason: { reason: "max_calls" } });
    expect(upstream).toHaveBeenCalledTimes(2);
    expect(one.snapshot()).toMatchObject({ calls: 1, pending: 0, unpricedCalls: 1 });
  });

  it("prices once with global interception active, strips attribution and never samples out spend", async () => {
    const { logger, upstream, records } = setup(true);
    const options = { maxCalls: 20, maxCostUsd: 1, priceOverrides: prices, sampleRate: 0 };
    const run = createAIRunGuard(logger, options);
    const send = run.fetch;
    for (let i = 0; i < 10; i++) {
      const response = await send(url, { ...request, headers: { "x-flarelog-user-id": "acme" } });
      expect((await response.json()).model).toBe("demo");
    }
    expect(new Headers(upstream.mock.calls[0][1]?.headers).has("x-flarelog-user-id")).toBe(false);
    expect(records).toHaveLength(10);
    expect(records[0]).toMatchObject({ userId: "acme", costUsd: 0.1 });
    expect(run.snapshot()).toMatchObject({ calls: 10, costUsd: 1, stopReason: "max_cost" });
    await expect(send(url, request)).rejects.toMatchObject({ reason: "max_cost" });
    expect(upstream).toHaveBeenCalledTimes(10);
  });

  it("lets the crossing call finish, and honours the configured multiplier", async () => {
    const { logger } = setup();
    const run = createAIRunGuard(logger, { maxCalls: 5, maxCostUsd: 0.15, costMultiplier: 2, pricing: () => 0.1 });
    expect((await run.fetch(url, request)).ok).toBe(true);
    expect(run.snapshot()).toMatchObject({ costUsd: 0.2, stopReason: "max_cost" });
    await expect(run.fetch(url)).rejects.toBeInstanceOf(AIRunLimitError);
  });

  it("handles unknown pricing without treating it as zero or losing the original response", async () => {
    const { logger, upstream } = setup();
    const run = createAIRunGuard(logger, { maxCalls: 5, maxCostUsd: 1, pricing: () => undefined });
    expect((await run.fetch(url, request)).status).toBe(200);
    await expect(run.fetch(url, request)).rejects.toMatchObject({ reason: "unpriced" });
    expect(upstream).toHaveBeenCalledOnce();
  });

  it("resets consecutive failures on success and preserves HTTP and network errors", async () => {
    const { logger, upstream } = setup();
    const run = createAIRunGuard(logger, { maxCalls: 10, maxConsecutiveFailures: 2 });
    const rateLimited = () => Response.json({ error: { message: "retry" } }, { status: 429 });
    const networkError = new Error("offline");
    upstream.mockResolvedValueOnce(rateLimited()).mockResolvedValueOnce(ok())
      .mockResolvedValueOnce(rateLimited()).mockRejectedValueOnce(networkError);
    expect((await run.fetch(url, request)).status).toBe(429);
    await run.fetch(url, request);
    expect(run.snapshot().consecutiveFailures).toBe(0);
    await run.fetch(url, request);
    await expect(run.fetch(url, request)).rejects.toBe(networkError);
    await expect(run.fetch(url, request)).rejects.toMatchObject({ reason: "failures" });
    expect(run.snapshot()).toMatchObject({ consecutiveFailures: 2, calls: 4, pending: 0 });
    expect(upstream).toHaveBeenCalledTimes(4);
  });

  it("returns SSE immediately and refuses parallel spending until the final usage event", async () => {
    const { logger, upstream, records } = setup();
    let stream!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({ start(controller) { stream = controller; } });
    upstream.mockResolvedValueOnce(new Response(body, { headers: { "content-type": "text/event-stream" } }));
    const run = createAIRunGuard(logger, { maxCalls: 5, maxCostUsd: 0.1, priceOverrides: prices });
    const response = await run.fetch(url, request);
    await expect(run.fetch(url, request)).rejects.toMatchObject({ reason: "pending_cost" });
    const data = 'data: {"usage":{"prompt_tokens":100,"completion_tokens":0}}\n\ndata: [DONE]\n\n';
    stream.enqueue(new TextEncoder().encode(data));
    stream.close();
    expect(await response.text()).toBe(data);
    await run.settled();
    expect(records).toHaveLength(1);
    expect(run.snapshot()).toMatchObject({ pending: 0, calls: 1, costUsd: 0.1 });
    await expect(run.fetch(url, request)).rejects.toMatchObject({ reason: "max_cost" });
    expect(upstream).toHaveBeenCalledOnce();
  });

  it("blocks the first excess identical tool invocation and latches the stop for future requests", async () => {
    const { logger, upstream } = setup();
    const run = createAIRunGuard(logger, { maxCalls: 5, maxRepeatedToolCalls: 2 });
    run.checkTool("search", "page1");
    run.checkTool("search", "page1");
    run.checkTool("search", "page2");
    run.checkTool("read", "page2");
    run.checkTool("read", "page2");
    expect(() => run.checkTool("read", "page2")).toThrow(AIRunLimitError);
    expect(() => run.checkTool("other", "new")).toThrow(AIRunLimitError);
    expect(JSON.stringify(run.snapshot())).not.toContain("page2");
    await expect(run.fetch(url)).rejects.toMatchObject({ reason: "tool_loop" });
    expect(upstream).not.toHaveBeenCalled();
  });

  it("does not count an interrupted stream with partial usage as a fully priced success", async () => {
    const { logger, upstream } = setup();
    let stream!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({ start(controller) { stream = controller; } });
    upstream.mockResolvedValueOnce(new Response(body, { headers: { "content-type": "text/event-stream" } }));
    const run = createAIRunGuard(logger, { maxCalls: 4, maxCostUsd: 1, pricing: () => 0.1 });
    const response = await run.fetch(url, request);
    const reader = response.body!.getReader();
    stream.enqueue(new TextEncoder().encode('data: {"usage":{"prompt_tokens":12}}\n\n'));
    await reader.read();
    stream.error(new Error("interrupted"));
    await expect(reader.read()).rejects.toThrow("interrupted");
    await run.settled();
    expect(run.snapshot()).toMatchObject({ pending: 0, unpricedCalls: 1, consecutiveFailures: 1, stopReason: "unpriced" });
  });

  it("validates limits and blocks a zero budget before the first request", async () => {
    const { logger, upstream } = setup();
    const invalid: AIRunOptions[] = [
      { maxCalls: 0 }, { maxCalls: 1.5 }, { maxCalls: 2, maxCostUsd: -1 },
      { maxCalls: 2, maxCostUsd: 1 }, { maxCalls: 2, maxRepeatedToolCalls: NaN },
      { maxCalls: 2, maxConsecutiveFailures: Infinity },
    ];
    for (const options of invalid) expect(() => createAIRunGuard(logger, options)).toThrow();
    const run = createAIRunGuard(logger, { maxCalls: 2, maxCostUsd: 0 });
    await expect(run.fetch(url)).rejects.toMatchObject({ reason: "max_cost" });
    expect(upstream).not.toHaveBeenCalled();
  });
});
