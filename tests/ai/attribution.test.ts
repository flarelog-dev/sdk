/**
 * Cost attribution: every AI call can carry the user and the feature it is
 * billed to, from wrapper options, request headers, withAIContext() or the
 * configured resolver — and the attribution headers never reach the provider.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { flarelog } from "../../src/factory";
import {
  flarelogAI,
  uninstrumentFetch,
  wrap,
  withAIContext,
  getAIContext,
  wrapWorkersAI,
  AI_USER_HEADER,
  AI_FEATURE_HEADER,
  AI_PLAN_HEADER,
} from "../../src/ai";
import { __setPassthroughFetch, __resetInterceptorState } from "../../src/ai/fetch-interceptor";
import { recordToLogAttributes } from "../../src/ai/span-attributes";
import { resolveAttribution, takeAttributionHeaders } from "../../src/ai/attribution";
import type { FlareLog } from "../../src/client";

type Entry = { message: string; metadata: Record<string, unknown> };

function openaiResponse(): Response {
  return new Response(
    JSON.stringify({ model: "gpt-4o", usage: { prompt_tokens: 100, completion_tokens: 50 } }),
    { status: 200, headers: { "content-type": "application/json" } }
  );
}

function captureLogger(): { logger: FlareLog; entries: Entry[] } {
  const entries: Entry[] = [];
  const logger = flarelog({ warnOnConsoleFallback: false, level: "DEBUG" });
  logger.info = (message: string, metadata?: Record<string, unknown>) => {
    entries.push({ message, metadata: metadata ?? {} });
  };
  logger.error = (message: string, metadata?: Record<string, unknown>) => {
    entries.push({ message, metadata: metadata ?? {} });
  };
  return { logger, entries };
}

function aiRecord(entries: Entry[]): Record<string, unknown> {
  const ai = entries.filter((e) => e.metadata["flarelog.kind"] === "ai_call");
  expect(ai).toHaveLength(1);
  return ai[0].metadata["flarelog.ai.record"] as Record<string, unknown>;
}

function callOpenAI(headers: Record<string, string> = {}): Promise<Response> {
  return fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: "Bearer sk-test", ...headers },
    body: JSON.stringify({ model: "gpt-4o", messages: [{ role: "user", content: "hi" }] }),
  });
}

describe("AI cost attribution", () => {
  let sentHeaders: Headers[];

  beforeEach(() => {
    sentHeaders = [];
    __setPassthroughFetch(
      vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
        sentHeaders.push(new Request(input as RequestInfo, init).headers);
        return openaiResponse();
      }) as unknown as typeof fetch
    );
  });

  afterEach(() => {
    uninstrumentFetch();
    __resetInterceptorState();
    vi.restoreAllMocks();
  });

  it("reads userId and feature from request headers and strips them before sending", async () => {
    const { logger, entries } = captureLogger();
    flarelogAI(logger);

    const res = await callOpenAI({ [AI_USER_HEADER]: "cus_42", [AI_FEATURE_HEADER]: "summarize" });
    expect(res.status).toBe(200);

    const record = aiRecord(entries);
    expect(record.userId).toBe("cus_42");
    expect(record.feature).toBe("summarize");

    const ai = entries.find((e) => e.metadata["flarelog.kind"] === "ai_call")!;
    expect(ai.metadata["flarelog.ai.user_id"]).toBe("cus_42");
    expect(ai.metadata["flarelog.ai.feature"]).toBe("summarize");

    expect(sentHeaders).toHaveLength(1);
    expect(sentHeaders[0].has(AI_USER_HEADER)).toBe(false);
    expect(sentHeaders[0].has(AI_FEATURE_HEADER)).toBe(false);
    expect(sentHeaders[0].get("authorization")).toBe("Bearer sk-test");
  });

  it("reads and strips the plan header", async () => {
    const { logger, entries } = captureLogger();
    flarelogAI(logger);

    await callOpenAI({ [AI_USER_HEADER]: "cus_1", [AI_PLAN_HEADER]: "pro" });

    const record = aiRecord(entries);
    expect(record.plan).toBe("pro");
    const ai = entries.find((e) => e.metadata["flarelog.kind"] === "ai_call")!;
    expect(ai.metadata["flarelog.ai.plan"]).toBe("pro");
    expect(sentHeaders[0].has(AI_PLAN_HEADER)).toBe(false);
  });

  it("strips a lone plan header too", async () => {
    const { logger } = captureLogger();
    flarelogAI(logger);
    await callOpenAI({ [AI_PLAN_HEADER]: "team" });
    expect(sentHeaders[0].has(AI_PLAN_HEADER)).toBe(false);
  });

  it("strips the headers from a Request object passed without init", async () => {
    const { logger, entries } = captureLogger();
    flarelogAI(logger, { propagateTrace: false });

    const req = new Request("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: "Bearer sk-test", [AI_USER_HEADER]: "u1" },
      body: JSON.stringify({ model: "gpt-4o", messages: [] }),
    });
    await fetch(req);

    expect(aiRecord(entries).userId).toBe("u1");
    expect(sentHeaders[0].has(AI_USER_HEADER)).toBe(false);
    expect(sentHeaders[0].get("authorization")).toBe("Bearer sk-test");
  });

  it("strips the headers even when the call is sampled out", async () => {
    const { logger, entries } = captureLogger();
    flarelogAI(logger, { sampleRate: 0 });

    await callOpenAI({ [AI_USER_HEADER]: "u1" });

    expect(entries.filter((e) => e.metadata["flarelog.kind"] === "ai_call")).toHaveLength(0);
    expect(sentHeaders[0].has(AI_USER_HEADER)).toBe(false);
  });

  it("attributes calls made inside withAIContext, across awaits", async () => {
    const { logger, entries } = captureLogger();
    flarelogAI(logger);

    await withAIContext({ userId: "u_ctx", feature: "chat" }, async () => {
      await Promise.resolve();
      await new Promise((r) => setTimeout(r, 1));
      await callOpenAI();
    });

    const record = aiRecord(entries);
    expect(record.userId).toBe("u_ctx");
    expect(record.feature).toBe("chat");
    expect(getAIContext()).toBeUndefined();
  });

  it("nested withAIContext keeps the outer userId and plan and overrides the feature", () => {
    withAIContext({ userId: "u1", plan: "pro", feature: "outer" }, () => {
      withAIContext({ feature: "inner" }, () => {
        expect(getAIContext()).toEqual({ userId: "u1", plan: "pro", feature: "inner" });
      });
      expect(getAIContext()).toEqual({ userId: "u1", plan: "pro", feature: "outer" });
    });
  });

  it("a context with only a plan still counts", () => {
    withAIContext({ plan: "free" }, () => {
      expect(getAIContext()).toEqual({ plan: "free" });
    });
  });

  it("headers win over withAIContext, which wins over the resolver", async () => {
    const { logger, entries } = captureLogger();
    flarelogAI(logger, { attribution: () => ({ userId: "u_resolver", feature: "f_resolver" }) });

    await withAIContext({ feature: "f_ctx" }, () => callOpenAI({ [AI_USER_HEADER]: "u_header" }));

    const record = aiRecord(entries);
    expect(record.userId).toBe("u_header");
    expect(record.feature).toBe("f_ctx");
  });

  it("falls back to the resolver and ignores one that throws", async () => {
    const { logger, entries } = captureLogger();
    flarelogAI(logger, { attribution: () => ({ userId: "u_resolver" }) });
    await callOpenAI();
    expect(aiRecord(entries).userId).toBe("u_resolver");

    uninstrumentFetch();
    __resetInterceptorState();
    __setPassthroughFetch(vi.fn().mockResolvedValue(openaiResponse()) as unknown as typeof fetch);
    const second = captureLogger();
    flarelogAI(second.logger, {
      attribution: () => {
        throw new Error("boom");
      },
    });
    const res = await callOpenAI();
    expect(res.status).toBe(200);
    const record = aiRecord(second.entries);
    expect(record.userId).toBeUndefined();
  });

  it("wires the resolver through flarelog({ ai: { attribution } })", async () => {
    const entries: Entry[] = [];
    const logger = flarelog({
      warnOnConsoleFallback: false,
      ai: { attribution: () => ({ userId: "u_factory", feature: "f_factory" }) },
    });
    logger.info = (message: string, metadata?: Record<string, unknown>) => {
      entries.push({ message, metadata: metadata ?? {} });
    };

    await callOpenAI();

    const record = aiRecord(entries);
    expect(record.userId).toBe("u_factory");
    expect(record.feature).toBe("f_factory");
  });

  it("leaves records without attribution unchanged", async () => {
    const { logger, entries } = captureLogger();
    flarelogAI(logger);
    await callOpenAI();
    const record = aiRecord(entries);
    expect("userId" in record).toBe(false);
    expect("feature" in record).toBe(false);
    expect(sentHeaders[0].get("authorization")).toBe("Bearer sk-test");
  });

  it("wrap() takes userId and feature options over the ambient context", async () => {
    const { logger, entries } = captureLogger();
    await withAIContext({ userId: "u_ctx", feature: "f_ctx" }, () =>
      wrap(async () => ({ model: "gpt-4o", usage: { prompt_tokens: 1, completion_tokens: 1 } }), {
        logger,
        provider: "openai",
        feature: "f_opt",
      })
    );
    const record = aiRecord(entries);
    expect(record.userId).toBe("u_ctx");
    expect(record.feature).toBe("f_opt");
  });

  it("wrapWorkersAI().run() accepts userId and feature", async () => {
    const { logger, entries } = captureLogger();
    const ai = wrapWorkersAI(
      { run: async () => ({ response: "hi", usage: { prompt_tokens: 3, completion_tokens: 2 } }) },
      logger
    );
    await ai.run("@cf/meta/llama-3.1-8b-instruct", { prompt: "hi" }, { userId: "u_w", feature: "f_w", plan: "team" });
    const record = aiRecord(entries);
    expect(record.userId).toBe("u_w");
    expect(record.feature).toBe("f_w");
    expect(record.plan).toBe("team");
  });
});

describe("attribution helpers", () => {
  it("trims, drops empty values and caps length", () => {
    const long = "x".repeat(500);
    expect(resolveAttribution({ userId: "  u1  ", feature: "   " })).toEqual({ userId: "u1" });
    expect(resolveAttribution({ userId: long }).userId).toHaveLength(128);
  });

  it("returns init unchanged when no attribution header is present", () => {
    const init = { method: "POST", headers: { a: "b" } };
    const out = takeAttributionHeaders("https://api.openai.com/v1/chat/completions", init);
    expect(out.init).toBe(init);
    expect(out.attribution).toEqual({});
  });

  it("ships attribution as flat log attributes", () => {
    const attrs = recordToLogAttributes({
      provider: "openai",
      model: "gpt-4o",
      operation: "chat",
      tokens: {},
      latency: {},
      userId: "u1",
      feature: "chat",
      plan: "pro",
    });
    expect(attrs["flarelog.ai.user_id"]).toBe("u1");
    expect(attrs["flarelog.ai.feature"]).toBe("chat");
    expect(attrs["flarelog.ai.plan"]).toBe("pro");
  });
});
