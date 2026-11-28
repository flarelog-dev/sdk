/**
 * Integration test: end-to-end fetch interception.
 *
 * Verifies the full pipeline:
 *   1. flarelogAI() activates the inert pre-wrapper
 *   2. A POST to api.openai.com/v1/chat/completions gets intercepted
 *   3. The mock response's usage is parsed
 *   4. Cost is computed
 *   5. A log entry with flarelog.kind = "ai_call" is emitted
 *   6. The caller still receives the original response body intact
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { flarelog } from "../../src/factory";
import { flarelogAI, uninstrumentFetch } from "../../src/ai";
import { computeCost } from "../../src/ai/prices";
import { __setPassthroughFetch, __resetInterceptorState } from "../../src/ai/fetch-interceptor";
import { Span } from "../../src/otel/span";

/**
 * Capture every attribute written to every span for the duration of a test.
 * Sample capture and the gen_ai.* semconv layer are span attributes, so
 * asserting on the log record alone cannot see them.
 */
function captureSpanAttributes(): Record<string, unknown> {
  const attrs: Record<string, unknown> = {};
  vi.spyOn(Span.prototype, "setAttribute").mockImplementation(function (this: Span, key: string, value: unknown) {
    attrs[key] = value;
    return this;
  });
  return attrs;
}

describe("flarelogAI end-to-end", () => {
  let loggedEntries: Array<{ level: string; message: string; metadata: Record<string, unknown> }>;

  beforeEach(() => {
    loggedEntries = [];
  });

  afterEach(() => {
    uninstrumentFetch();
    __resetInterceptorState();
    vi.restoreAllMocks();
  });

  it("intercepts an OpenAI chat completion call", async () => {
    // Stub fetch to return a canned OpenAI response.
    const mockResponse = new Response(
      JSON.stringify({
        id: "chatcmpl-abc",
        object: "chat.completion",
        model: "gpt-4o-2024-08-06",
        choices: [
          {
            message: { role: "assistant", content: "Hello!" },
            finish_reason: "stop",
            index: 0,
          },
        ],
        usage: {
          prompt_tokens: 10,
          completion_tokens: 5,
          total_tokens: 15,
          prompt_tokens_details: { cached_tokens: 4 },
        },
      }),
      {
        status: 200,
        headers: {
          "content-type": "application/json",
          "x-request-id": "req_test_123",
        },
      }
    );
    __setPassthroughFetch(vi.fn().mockResolvedValue(mockResponse) as unknown as typeof fetch);

    // Set up FlareLog + AI instrumentation.
    // Use warnOnConsoleFallback: false to suppress the noisy "no backend" warning.
    const logger = flarelog({ warnOnConsoleFallback: false, level: "DEBUG" });

    // Intercept logger.info to capture entries without shipping them anywhere.
    // The console transport will still print to stdout — that's fine for tests.
    const origInfo = logger.info.bind(logger);
    logger.info = (message: string, metadata?: Record<string, unknown>) => {
      loggedEntries.push({ level: "info", message, metadata: metadata ?? {} });
      // Don't call origInfo — keeps test output clean.
    };

    // Opt in to local pricing; by default FlareLog prices calls on ingest.
    flarelogAI(logger, { pricing: computeCost });

    // Make an OpenAI-shaped call.
    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: "Bearer sk-test" },
      body: JSON.stringify({
        model: "gpt-4o",
        messages: [{ role: "user", content: "Say hello" }],
      }),
    });

    // Caller should still get the response body intact.
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.choices[0].message.content).toBe("Hello!");
    expect(body.usage.prompt_tokens).toBe(10);

    // Find the AI call log entry.
    const aiEntries = loggedEntries.filter(
      (e) => e.metadata["flarelog.kind"] === "ai_call"
    );
    expect(aiEntries).toHaveLength(1);

    const entry = aiEntries[0];
    const record = entry.metadata["flarelog.ai.record"] as Record<string, unknown>;
    expect(record).toBeDefined();
    expect(record.provider).toBe("openai");
    expect(record.model).toBe("gpt-4o-2024-08-06"); // Updated from server response
    expect(record.tokens).toEqual({ input: 10, output: 5, cachedInput: 4 });
    // OpenAI prompt_tokens INCLUDES cached_tokens → fresh = 10-4 = 6.
    expect(record.costUsd).toBeCloseTo(0.00007, 8); // 6*2.5/1M + 4*1.25/1M + 5*10/1M = $0.00007
    expect(record.requestId).toBe("req_test_123");
    expect(record.status).toBe(200);
    expect(record.latency.total).toBeGreaterThanOrEqual(0);
    expect(entry.message).toContain("gpt-4o");
  });

  it("does not intercept non-AI fetches", async () => {
    const mockResponse = new Response("OK", { status: 200 });
    const fetchSpy = vi.fn().mockResolvedValue(mockResponse) as unknown as typeof fetch;
    __setPassthroughFetch(fetchSpy);

    const logger = flarelog({ warnOnConsoleFallback: false });
    logger.info = () => {}; // suppress all logging
    flarelogAI(logger);

    await fetch("https://example.com/api/users");

    // Should have called the original fetch directly (via our wrapper, but
    // still only one fetch call total).
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(loggedEntries.filter((e) => e.metadata["flarelog.kind"] === "ai_call")).toHaveLength(0);
  });

  it("intercepts streaming responses and still returns body to caller", async () => {
    // OpenAI-style SSE stream.
    const sseBody = [
      'data: {"choices":[{"delta":{"content":"Hello"}}]}',
      "",
      'data: {"choices":[{"delta":{"content":" world"}}]}',
      "",
      'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":5,"completion_tokens":2}}',
      "",
      "data: [DONE]",
      "",
      "",
    ].join("\n");

    const mockResponse = new Response(sseBody, {
      status: 200,
      headers: {
        "content-type": "text/event-stream",
        "x-request-id": "req_stream_456",
      },
    });
    __setPassthroughFetch(vi.fn().mockResolvedValue(mockResponse) as unknown as typeof fetch);

    const logger = flarelog({ warnOnConsoleFallback: false });
    logger.info = (message: string, metadata?: Record<string, unknown>) => {
      loggedEntries.push({ level: "info", message, metadata: metadata ?? {} });
    };
    flarelogAI(logger);

    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: "Bearer sk-test" },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        stream: true,
        messages: [{ role: "user", content: "Say hi" }],
      }),
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/event-stream");

    // Caller should be able to read the stream normally.
    const text = await response.text();
    expect(text).toContain("Hello");
    expect(text).toContain("world");
    expect(text).toContain("[DONE]");

    // Wait a tick for the background telemetry read to complete.
    await new Promise((resolve) => setTimeout(resolve, 50));

    const aiEntries = loggedEntries.filter(
      (e) => e.metadata["flarelog.kind"] === "ai_call"
    );
    expect(aiEntries).toHaveLength(1);

    const record = aiEntries[0].metadata["flarelog.ai.record"] as Record<string, unknown>;
    expect(record.streamed).toBe(true);
    expect(record.tokens).toEqual({ input: 5, output: 2 });
    expect(record.latency.streamChunks).toBeGreaterThan(0);
  });

  it("returns streaming responses immediately, finalizing telemetry in the background", async () => {
    const FINAL_CHUNK_DELAY = 300;
    const enc = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"Hi"}}]}\n\n'));
        setTimeout(() => {
          controller.enqueue(enc.encode('data: {"choices":[],"usage":{"prompt_tokens":5,"completion_tokens":2}}\n\n'));
          controller.enqueue(enc.encode("data: [DONE]\n\n"));
          controller.close();
        }, FINAL_CHUNK_DELAY);
      },
    });
    __setPassthroughFetch(
      vi.fn().mockImplementation(async () =>
        new Response(stream, {
          status: 200,
          headers: { "content-type": "text/event-stream" },
        })
      ) as unknown as typeof fetch
    );

    const logger = flarelog({ warnOnConsoleFallback: false });
    logger.info = (message: string, metadata?: Record<string, unknown>) => {
      loggedEntries.push({ level: "info", message, metadata: metadata ?? {} });
    };
    flarelogAI(logger);

    const t0 = Date.now();
    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: "Bearer sk-test" },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        stream: true,
        messages: [{ role: "user", content: "Say hi" }],
      }),
    });
    const tResolve = Date.now() - t0;

    // fetch() must resolve when headers arrive — NOT after the full stream.
    expect(tResolve).toBeLessThan(FINAL_CHUNK_DELAY);

    // The first chunk is readable immediately, while the upstream is still open.
    const reader = response.body!.getReader();
    const first = await reader.read();
    expect(new TextDecoder().decode(first.value)).toContain("Hi");
    expect(Date.now() - t0).toBeLessThan(FINAL_CHUNK_DELAY);

    // No telemetry yet — the stream hasn't completed.
    expect(loggedEntries.filter((e) => e.metadata["flarelog.kind"] === "ai_call")).toHaveLength(0);

    // Drain the rest so the telemetry branch completes.
    while (!(await reader.read()).done) { /* drain */ }

    // Background finalization happens once the stream completes.
    await vi.waitFor(() => {
      const aiEntries = loggedEntries.filter((e) => e.metadata["flarelog.kind"] === "ai_call");
      expect(aiEntries).toHaveLength(1);
      const record = aiEntries[0].metadata["flarelog.ai.record"] as Record<string, unknown>;
      expect(record.tokens).toEqual({ input: 5, output: 2 });
      expect(record.streamed).toBe(true);
    }, { timeout: 2000 });
  });

  it("preserves Request headers when injecting traceparent", async () => {
    let seenHeaders: Headers | null = null;
    __setPassthroughFetch(
      vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
        // Mirror the real fetch(Request, init) merge semantics.
        seenHeaders = new Request(input as RequestInfo, init).headers;
        return new Response(
          JSON.stringify({ model: "gpt-4o", usage: { prompt_tokens: 1, completion_tokens: 1 } }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }) as unknown as typeof fetch
    );

    const logger = flarelog({ warnOnConsoleFallback: false });
    logger.info = () => {};
    flarelogAI(logger);

    // Caller passes a Request object (no init) — its headers must survive
    // traceparent injection (previously they were replaced entirely).
    const req = new Request("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: "Bearer sk-secret",
        "content-type": "application/json",
        "openai-beta": "assistants=v2",
      },
      body: JSON.stringify({ model: "gpt-4o", messages: [{ role: "user", content: "hi" }] }),
    });
    const response = await fetch(req);

    expect(response.status).toBe(200);
    expect(seenHeaders).not.toBeNull();
    expect(seenHeaders!.get("authorization")).toBe("Bearer sk-secret");
    expect(seenHeaders!.get("content-type")).toBe("application/json");
    expect(seenHeaders!.get("openai-beta")).toBe("assistants=v2");
  });

  it("captures errors and still throws", async () => {
    const errorResponse = new Response(
      JSON.stringify({
        error: {
          type: "rate_limit_exceeded",
          message: "You hit the rate limit.",
        },
      }),
      {
        status: 429,
        headers: { "content-type": "application/json" },
      }
    );
    __setPassthroughFetch(vi.fn().mockResolvedValue(errorResponse) as unknown as typeof fetch);

    const logger = flarelog({ warnOnConsoleFallback: false });
    logger.error = (message: string, metadata?: Record<string, unknown>) => {
      loggedEntries.push({ level: "error", message, metadata: metadata ?? {} });
    };
    flarelogAI(logger);

    // The fetch itself doesn't throw — it returns the error Response.
    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      body: JSON.stringify({ model: "gpt-4o", messages: [] }),
    });

    expect(response.status).toBe(429);

    // Should have logged an error entry.
    const errorEntries = loggedEntries.filter(
      (e) =>
        e.metadata["flarelog.kind"] === "ai_call" &&
        e.metadata["flarelog.ai.error"] === true
    );
    expect(errorEntries).toHaveLength(1);

    const record = errorEntries[0].metadata["flarelog.ai.record"] as Record<string, unknown>;
    expect(record.errorType).toBe("rate_limit_exceeded");
    expect(record.errorMessage).toBe("You hit the rate limit.");
    expect(record.status).toBe(429);
  });

  it("respects shouldInstrument filter", async () => {
    const mockResponse = new Response(
      JSON.stringify({
        model: "gpt-4o",
        choices: [{ message: { content: "Hi" } }],
        usage: { prompt_tokens: 1, completion_tokens: 1 },
      }),
      { status: 200, headers: { "content-type": "application/json" } }
    );
    const fetchSpy = vi.fn().mockResolvedValue(mockResponse) as unknown as typeof fetch;
    __setPassthroughFetch(fetchSpy);

    const logger = flarelog({ warnOnConsoleFallback: false });
    logger.info = (message: string, metadata?: Record<string, unknown>) => {
      loggedEntries.push({ level: "info", message, metadata: metadata ?? {} });
    };
    flarelogAI(logger, {
      shouldInstrument: (url) => !url.includes("/internal/"),
    });

    // This call should be intercepted.
    await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      body: JSON.stringify({ model: "gpt-4o", messages: [] }),
    });
    expect(loggedEntries.filter((e) => e.metadata["flarelog.kind"] === "ai_call")).toHaveLength(1);

    // This call should NOT be intercepted (but should still work).
    loggedEntries.length = 0;
    await fetch("https://api.openai.com/internal/health", {
      method: "POST",
      body: JSON.stringify({ model: "gpt-4o", messages: [] }),
    });
    expect(loggedEntries.filter((e) => e.metadata["flarelog.kind"] === "ai_call")).toHaveLength(0);
  });

  it("a throwing shouldInstrument filter does not break the caller's request", async () => {
    const mockResponse = new Response(
      JSON.stringify({
        model: "gpt-4o",
        choices: [{ message: { content: "Hi" } }],
        usage: { prompt_tokens: 1, completion_tokens: 1 },
      }),
      { status: 200, headers: { "content-type": "application/json" } }
    );
    const fetchSpy = vi.fn().mockResolvedValue(mockResponse) as unknown as typeof fetch;
    __setPassthroughFetch(fetchSpy);

    const logger = flarelog({ warnOnConsoleFallback: false });
    logger.info = (message: string, metadata?: Record<string, unknown>) => {
      loggedEntries.push({ level: "info", message, metadata: metadata ?? {} });
    };
    flarelogAI(logger, {
      shouldInstrument: () => {
        throw new Error("filter exploded");
      },
    });

    // The SDK's contract is that instrumentation never breaks the host app, so
    // a user filter that throws must fail open, not propagate.
    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      body: JSON.stringify({ model: "gpt-4o", messages: [] }),
    });

    expect(response.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalled();
    expect(loggedEntries.filter((e) => e.metadata["flarelog.kind"] === "ai_call")).toHaveLength(0);
  });

  it("captureSamples: false ships neither prompt nor completion content", async () => {
    const mockResponse = new Response(
      JSON.stringify({
        model: "gpt-4o",
        choices: [{ message: { content: "SECRET-COMPLETION-PII" } }],
        usage: { prompt_tokens: 1, completion_tokens: 1 },
      }),
      { status: 200, headers: { "content-type": "application/json" } }
    );
    __setPassthroughFetch(vi.fn().mockResolvedValue(mockResponse) as unknown as typeof fetch);

    const spanAttrs = captureSpanAttributes();
    const logger = flarelog({ warnOnConsoleFallback: false });
    logger.info = (message: string, metadata?: Record<string, unknown>) => {
      loggedEntries.push({ level: "info", message, metadata: metadata ?? {} });
    };
    flarelogAI(logger, { captureSamples: false });

    await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      body: JSON.stringify({ model: "gpt-4o", messages: [{ role: "user", content: "SECRET-PROMPT-PII" }] }),
    });

    // Both sides must be gated. The completion side used to leak even with
    // captureSamples off, because only the prompt was checked.
    expect(spanAttrs["flarelog.ai.prompt_sample"]).toBeUndefined();
    expect(spanAttrs["flarelog.ai.completion_sample"]).toBeUndefined();
    expect(JSON.stringify(spanAttrs)).not.toContain("SECRET-COMPLETION-PII");
    expect(JSON.stringify(spanAttrs)).not.toContain("SECRET-PROMPT-PII");
  });

  it("captureSamples: true captures the completion", async () => {
    const mockResponse = new Response(
      JSON.stringify({
        model: "gpt-4o",
        choices: [{ message: { content: "the completion body" } }],
        usage: { prompt_tokens: 1, completion_tokens: 1 },
      }),
      { status: 200, headers: { "content-type": "application/json" } }
    );
    __setPassthroughFetch(vi.fn().mockResolvedValue(mockResponse) as unknown as typeof fetch);

    const spanAttrs = captureSpanAttributes();
    const logger = flarelog({ warnOnConsoleFallback: false });
    logger.info = (message: string, metadata?: Record<string, unknown>) => {
      loggedEntries.push({ level: "info", message, metadata: metadata ?? {} });
    };
    flarelogAI(logger, { captureSamples: true });

    await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      body: JSON.stringify({ model: "gpt-4o", messages: [{ role: "user", content: "the prompt body" }] }),
    });

    expect(spanAttrs["flarelog.ai.prompt_sample"]).toBe("the prompt body");
    expect(spanAttrs["flarelog.ai.completion_sample"]).toBe("the completion body");
  });

  it("recognizes custom OpenAI-compatible hosts", async () => {
    const mockResponse = new Response(
      JSON.stringify({
        model: "meta-llama/llama-3.3-70b-instruct-turbo",
        choices: [{ message: { content: "Hi" } }],
        usage: { prompt_tokens: 10, completion_tokens: 5 },
      }),
      { status: 200, headers: { "content-type": "application/json" } }
    );
    __setPassthroughFetch(vi.fn().mockResolvedValue(mockResponse) as unknown as typeof fetch);

    const logger = flarelog({ warnOnConsoleFallback: false });
    logger.info = (message: string, metadata?: Record<string, unknown>) => {
      loggedEntries.push({ level: "info", message, metadata: metadata ?? {} });
    };
    flarelogAI(logger, {
      pricing: computeCost,
      extraProviderHosts: [
        { pattern: "api.together.xyz", provider: "openai" },
      ],
    });

    await fetch("https://api.together.xyz/v1/chat/completions", {
      method: "POST",
      body: JSON.stringify({
        model: "meta-llama/llama-3.3-70b-instruct-turbo",
        messages: [{ role: "user", content: "Hi" }],
      }),
    });

    const aiEntries = loggedEntries.filter(
      (e) => e.metadata["flarelog.kind"] === "ai_call"
    );
    expect(aiEntries).toHaveLength(1);
    const record = aiEntries[0].metadata["flarelog.ai.record"] as Record<string, unknown>;
    expect(record.provider).toBe("openai");
    expect(record.model).toBe("meta-llama/llama-3.3-70b-instruct-turbo");
    expect(record.costUsd).toBeCloseTo(0.0000156, 9); // (10*1.04 + 5*1.04)/1M, catalog rate for meta-llama/llama-3.3-70b-instruct-turbo
  });
});
