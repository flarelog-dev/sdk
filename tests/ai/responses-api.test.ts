/**
 * OpenAI Responses API (`/v1/responses`). The AI SDK's `openai("model")`
 * calls it by default since AI SDK 5, so its token usage has to be read
 * like Chat Completions usage.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { openaiMatcher } from "../../src/ai/providers/openai";
import { flarelog } from "../../src/factory";
import { flarelogAI, uninstrumentFetch } from "../../src/ai";
import { __setPassthroughFetch, __resetInterceptorState } from "../../src/ai/fetch-interceptor";

const RESPONSE = {
  id: "resp_1",
  object: "response",
  created_at: 1,
  model: "gpt-4o-mini-2024-07-18",
  status: "completed",
  output: [
    {
      type: "function_call",
      id: "fc_1",
      call_id: "call_1",
      name: "get_weather",
      arguments: '{"city":"Paris"}',
      status: "completed",
    },
    {
      type: "message",
      id: "msg_1",
      status: "completed",
      role: "assistant",
      content: [{ type: "output_text", text: "It's sunny.", annotations: [] }],
    },
  ],
  usage: {
    input_tokens: 120,
    output_tokens: 40,
    total_tokens: 160,
    input_tokens_details: { cached_tokens: 100 },
    output_tokens_details: { reasoning_tokens: 16 },
  },
};

describe("openaiMatcher with the Responses API", () => {
  it("reads input, output, cached and reasoning tokens", () => {
    const parsed = openaiMatcher.parseResponse(RESPONSE);
    expect(parsed.tokens).toEqual({ input: 120, output: 40, cachedInput: 100, reasoning: 16 });
    expect(parsed.model).toBe("gpt-4o-mini-2024-07-18");
  });

  it("reads function calls from output", () => {
    const parsed = openaiMatcher.parseResponse(RESPONSE);
    expect(parsed.toolCalls).toEqual([
      { id: "call_1", name: "get_weather", argumentLength: 16, argumentTokens: 4 },
    ]);
  });

  it("still reads Chat Completions usage", () => {
    const parsed = openaiMatcher.parseResponse({
      model: "gpt-4o",
      usage: { prompt_tokens: 10, completion_tokens: 5, prompt_tokens_details: { cached_tokens: 4 } },
    });
    expect(parsed.tokens).toEqual({ input: 10, output: 5, cachedInput: 4 });
  });

  it("takes usage from response.completed and ends the stream there", () => {
    const parsed = openaiMatcher.parseStreamChunk?.(
      JSON.stringify({ type: "response.completed", sequence_number: 9, response: RESPONSE })
    );
    expect(parsed?.tokens).toEqual({ input: 120, output: 40, cachedInput: 100, reasoning: 16 });
    expect(parsed?.done).toBe(true);
    // Function calls come from response.output_item.done, not from the final copy of `output`.
    expect(parsed?.toolCalls).toBeUndefined();
  });

  it("takes usage from response.incomplete too", () => {
    const parsed = openaiMatcher.parseStreamChunk?.(
      JSON.stringify({ type: "response.incomplete", response: { ...RESPONSE, status: "incomplete" } })
    );
    expect(parsed?.tokens?.input).toBe(120);
  });

  it("reads a function call from response.output_item.done", () => {
    const parsed = openaiMatcher.parseStreamChunk?.(
      JSON.stringify({ type: "response.output_item.done", output_index: 0, item: RESPONSE.output[0] })
    );
    expect(parsed?.toolCalls?.map((c) => c.name)).toEqual(["get_weather"]);
  });

  it("ignores events without usage", () => {
    const created = openaiMatcher.parseStreamChunk?.(
      JSON.stringify({ type: "response.created", response: { ...RESPONSE, usage: null, status: "in_progress" } })
    );
    expect(created?.tokens).toBeUndefined();
    const delta = openaiMatcher.parseStreamChunk?.(JSON.stringify({ type: "response.output_text.delta", delta: "Hi" }));
    expect(delta?.tokens).toBeUndefined();
    expect(delta?.done).toBeUndefined();
  });
});

describe("Responses API calls through the fetch interceptor", () => {
  let entries: Array<Record<string, unknown>>;

  beforeEach(() => {
    entries = [];
  });

  afterEach(() => {
    uninstrumentFetch();
    __resetInterceptorState();
    vi.restoreAllMocks();
  });

  function setup(response: Response) {
    __setPassthroughFetch(vi.fn().mockResolvedValue(response) as unknown as typeof fetch);
    const logger = flarelog({ warnOnConsoleFallback: false });
    logger.info = (_message: string, metadata?: Record<string, unknown>) => {
      if (metadata?.["flarelog.kind"] === "ai_call") entries.push(metadata["flarelog.ai.record"] as Record<string, unknown>);
    };
    flarelogAI(logger);
  }

  const request = (body: Record<string, unknown>) =>
    fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: { Authorization: "Bearer sk-test", "content-type": "application/json" },
      body: JSON.stringify({ model: "gpt-4o-mini", ...body }),
    });

  it("records tokens for a JSON response", async () => {
    setup(new Response(JSON.stringify(RESPONSE), { headers: { "content-type": "application/json" } }));
    const res = await request({ input: [{ role: "user", content: [{ type: "input_text", text: "Weather?" }] }] });
    expect((await res.json()).id).toBe("resp_1");
    await new Promise((r) => setTimeout(r, 20));

    expect(entries).toHaveLength(1);
    expect(entries[0].tokens).toEqual({ input: 120, output: 40, cachedInput: 100, reasoning: 16 });
    expect(entries[0].model).toBe("gpt-4o-mini-2024-07-18");
    expect(entries[0].toolCalls).toHaveLength(1);
  });

  it("records tokens for a streamed response", async () => {
    const events = [
      { type: "response.created", response: { ...RESPONSE, usage: null, output: [], status: "in_progress" } },
      { type: "response.output_item.done", output_index: 0, item: RESPONSE.output[0] },
      { type: "response.output_text.delta", output_index: 1, delta: "It's sunny." },
      { type: "response.completed", response: RESPONSE },
    ];
    const sse = events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
    setup(new Response(sse, { headers: { "content-type": "text/event-stream" } }));

    const res = await request({ input: "Weather?", stream: true });
    expect(await res.text()).toContain("response.completed");
    await new Promise((r) => setTimeout(r, 50));

    expect(entries).toHaveLength(1);
    expect(entries[0].streamed).toBe(true);
    expect(entries[0].tokens).toEqual({ input: 120, output: 40, cachedInput: 100, reasoning: 16 });
    expect((entries[0].toolCalls as unknown[]).length).toBe(1);
  });
});
