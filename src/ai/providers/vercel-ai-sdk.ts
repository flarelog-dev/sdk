/**
 * Vercel AI SDK integration.
 *
 * Most apps don't need this file: with `ai: true` (or `flarelogAI()`), the
 * fetch interceptor already records every AI SDK call to a direct provider
 * (`@ai-sdk/openai`, `@ai-sdk/anthropic`, ...), because those providers call
 * `fetch()`. Per-customer cost comes from the AI SDK's own `headers` option:
 *
 * ```ts
 * await generateText({
 *   model: openai("gpt-4o-mini"),
 *   prompt,
 *   headers: { "x-flarelog-user-id": user.id, "x-flarelog-feature": "chat" },
 * });
 * ```
 *
 * `withFlarelog()` is for apps that don't turn on `ai: true`. It reads the
 * usage the AI SDK reports on the result (AI SDK 4 and later), so it also
 * works for models the interceptor doesn't recognise. When `ai: true` is on
 * it records nothing, so a call is never counted twice.
 *
 * ```ts
 * const { text } = await withFlarelog(generateText({ model, prompt }), { logger });
 *
 * // streamText returns its result right away; the call is recorded once the stream ends.
 * const result = withFlarelog(streamText({ model, prompt }), { logger });
 * return result.toTextStreamResponse();
 * ```
 */

import type { FlareLog } from "../../client";
import type { AICallRecord, AIProvider, AITokenUsage } from "../types";
import { attachRecordToSpan, recordToLogAttributes } from "../span-attributes";
import { applyAttribution, resolveAttribution } from "../attribution";
import { isFetchInstrumented } from "../fetch-interceptor";

interface WrapperOptions {
  logger: FlareLog;
  /** Tags attached to the span (e.g. { route: "/chat", customer: "acme" }). */
  tags?: Record<string, string>;
  /** Provider hint (used for cost lookup). Detected from the result if omitted. */
  provider?: AIProvider;
  /** End user / customer the call is billed to. Overrides `withAIContext()`. */
  userId?: string;
  /** Product feature that made the call. Overrides `withAIContext()`. */
  feature?: string;
  /** The customer's subscription plan, for margin per customer. Overrides `withAIContext()`. */
  plan?: string;
}

let warnedDuplicate = false;

/**
 * Record a Vercel AI SDK call: pass the promise from `generateText` /
 * `generateObject`, or the result of `streamText` / `streamObject`.
 *
 * Returns what it was given, so it drops into existing code. Streaming
 * results are returned immediately and recorded when the stream finishes.
 */
export function withFlarelog<T extends AISDKStreamResult>(result: T, opts: WrapperOptions): T;
export function withFlarelog<T extends AISDKResult>(promise: Promise<T>, opts: WrapperOptions): Promise<T>;
export function withFlarelog<T>(call: T | Promise<T>, opts: WrapperOptions): T | Promise<T> {
  if (isFetchInstrumented()) {
    // ai: true already recorded the provider request itself.
    if (!warnedDuplicate && (opts.userId || opts.feature || opts.plan) && typeof console !== "undefined") {
      warnedDuplicate = true;
      // eslint-disable-next-line no-console
      console.warn(
        "[FlareLog] withFlarelog() records nothing while ai: true is on, so its userId/feature/plan are ignored. " +
          "Pass them as x-flarelog-* request headers or with withAIContext() instead."
      );
    }
    return call;
  }

  const startTime = Date.now();
  // Resolve now, while the caller's context is still active.
  const attribution = resolveAttribution({ userId: opts.userId, feature: opts.feature, plan: opts.plan });

  if (isPromiseLike(call)) {
    return opts.logger.startSpan(
      "ai.vercel_sdk",
      async (span) => {
        span.setAttribute("gen_ai.provider.name", "vercel_ai_sdk");
        try {
          const result = await call;
          const r = result as AISDKResult;
          emitRecord(opts, span, await buildRecord(r, r.totalUsage ?? r.usage, opts, startTime, false), attribution);
          return result;
        } catch (err) {
          emitError(opts, span, err, startTime, false, attribution);
          throw err;
        }
      },
      { kind: 2 }
    );
  }

  const stream = call as AISDKStreamResult;
  const usage = stream && typeof stream === "object" ? (stream.totalUsage ?? stream.usage) : undefined;
  if (!isPromiseLike(usage)) return call; // Not an AI SDK result: leave it alone.

  void opts.logger
    .startSpan(
      "ai.vercel_sdk",
      async (span) => {
        span.setAttribute("gen_ai.provider.name", "vercel_ai_sdk");
        try {
          const finalUsage = await usage;
          const response = await settle(stream.response);
          const providerMetadata = await settle(stream.providerMetadata);
          emitRecord(
            opts,
            span,
            await buildRecord({ response, providerMetadata }, finalUsage, opts, startTime, true),
            attribution
          );
        } catch (err) {
          emitError(opts, span, err, startTime, true, attribution);
        }
      },
      { kind: 2 }
    )
    .catch(() => {
      // Telemetry must never surface as an unhandled rejection in the app.
    });
  return call;
}

type Span = Parameters<Parameters<FlareLog["startSpan"]>[1]>[0];
type Attribution = ReturnType<typeof resolveAttribution>;

async function buildRecord(
  result: Pick<AISDKResult, "response" | "model" | "providerMetadata">,
  usage: AISDKUsage | undefined,
  opts: WrapperOptions,
  startTime: number,
  streamed: boolean
): Promise<AICallRecord> {
  const modelId = result.response?.modelId ?? result.model?.id ?? "unknown";
  const provider = opts.provider ?? detectProvider(result.providerMetadata, modelId);
  const record: AICallRecord = {
    provider,
    model: modelId,
    operation: "chat",
    tokens: tokensFromUsage(usage, provider),
    latency: { total: Date.now() - startTime },
    tags: opts.tags,
  };
  if (streamed) record.streamed = true;
  return record;
}

function emitRecord(opts: WrapperOptions, span: Span, record: AICallRecord, attribution: Attribution): void {
  applyAttribution(record, attribution);
  attachRecordToSpan(span, record);
  opts.logger.info(`AI call: ${record.model}`, {
    "flarelog.ai.record": record,
    "flarelog.kind": "ai_call",
    "flarelog.ai.wrapper": "vercel_sdk",
    ...recordToLogAttributes(record),
  });
}

function emitError(
  opts: WrapperOptions,
  span: Span,
  err: unknown,
  startTime: number,
  streamed: boolean,
  attribution: Attribution
): void {
  const record: AICallRecord = {
    provider: opts.provider ?? "vercel_ai_sdk",
    model: "unknown",
    operation: "chat",
    tokens: {},
    latency: { total: Date.now() - startTime },
    errorType: err instanceof Error ? err.name : "Error",
    errorMessage: err instanceof Error ? err.message : String(err),
    tags: opts.tags,
  };
  if (streamed) record.streamed = true;
  applyAttribution(record, attribution);
  attachRecordToSpan(span, record);
  span.recordException(err as Error);
  opts.logger.error(`AI call failed: vercel_sdk`, {
    "flarelog.ai.record": record,
    "flarelog.kind": "ai_call",
    "flarelog.ai.wrapper": "vercel_sdk",
    "flarelog.ai.error": true,
    ...recordToLogAttributes(record),
  });
}

/**
 * Token counts from AI SDK usage. AI SDK 5+ reports `inputTokens` /
 * `outputTokens` (with cache and reasoning details); AI SDK 4 reported
 * `promptTokens` / `completionTokens`.
 *
 * The AI SDK's `inputTokens` includes cached tokens. FlareLog prices
 * Anthropic input as fresh tokens only (that's how Anthropic bills), so for
 * Anthropic the cached and cache-write tokens are split out of it.
 */
export function tokensFromUsage(usage: AISDKUsage | undefined, provider: AIProvider): AITokenUsage {
  if (!usage) return {};
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
  const inputTotal = num(usage.inputTokens) ?? num(usage.promptTokens);
  const output = num(usage.outputTokens) ?? num(usage.completionTokens);
  const cacheRead = num(usage.inputTokenDetails?.cacheReadTokens) ?? num(usage.cachedInputTokens);
  const cacheWrite = num(usage.inputTokenDetails?.cacheWriteTokens);
  const reasoning = num(usage.outputTokenDetails?.reasoningTokens) ?? num(usage.reasoningTokens);

  const tokens: AITokenUsage = {};
  if (provider === "anthropic" && inputTotal !== undefined) {
    tokens.input = num(usage.inputTokenDetails?.noCacheTokens) ?? Math.max(0, inputTotal - (cacheRead ?? 0) - (cacheWrite ?? 0));
    if (cacheWrite !== undefined) tokens.cacheCreationInput = cacheWrite;
  } else if (inputTotal !== undefined) {
    tokens.input = inputTotal;
  }
  if (output !== undefined) tokens.output = output;
  if (cacheRead !== undefined) tokens.cachedInput = cacheRead;
  // Anthropic doesn't report reasoning separately from output.
  if (reasoning !== undefined && provider !== "anthropic") tokens.reasoning = reasoning;
  return tokens;
}

/** Usage as the AI SDK reports it (4.x and 5+ field names). */
export interface AISDKUsage {
  inputTokens?: number;
  outputTokens?: number;
  inputTokenDetails?: { noCacheTokens?: number; cacheReadTokens?: number; cacheWriteTokens?: number };
  outputTokenDetails?: { textTokens?: number; reasoningTokens?: number };
  /** AI SDK 5 */
  cachedInputTokens?: number;
  /** AI SDK 5 */
  reasoningTokens?: number;
  /** AI SDK 4 */
  promptTokens?: number;
  /** AI SDK 4 */
  completionTokens?: number;
  totalTokens?: number;
}

/**
 * Minimal shape we need from a `generateText` / `generateObject` result.
 * The real types are exported by `ai` — we declare a structural subset
 * to avoid adding `ai` as a peer dependency.
 */
export interface AISDKResult {
  /** Last step's usage (AI SDK 5+), or the call's usage (AI SDK 4). */
  usage?: AISDKUsage;
  /** Usage over all steps (AI SDK 5+). */
  totalUsage?: AISDKUsage;
  response?: { modelId?: string };
  providerMetadata?: Record<string, unknown>;
  /** AI SDK 4 */
  model?: { id?: string; provider?: string };
}

/** Minimal shape we need from a `streamText` / `streamObject` result: its values are promises. */
export interface AISDKStreamResult {
  usage?: PromiseLike<AISDKUsage>;
  totalUsage?: PromiseLike<AISDKUsage>;
  response?: PromiseLike<{ modelId?: string }>;
  providerMetadata?: PromiseLike<Record<string, unknown> | undefined>;
}

const KNOWN_PROVIDERS = ["openai", "anthropic", "google", "mistral", "cohere", "groq", "xai", "deepseek", "bedrock"];

/**
 * The provider behind a call: from the result's provider metadata (AI SDK 5+
 * keys it by provider), else from the model ID.
 */
function detectProvider(providerMetadata: Record<string, unknown> | undefined, modelId: string): AIProvider {
  if (providerMetadata && typeof providerMetadata === "object") {
    const key = Object.keys(providerMetadata).find((k) => KNOWN_PROVIDERS.includes(k));
    if (key) return key;
  }
  return detectProviderFromModelId(modelId);
}

function detectProviderFromModelId(id: string): AIProvider {
  const lower = id.toLowerCase();
  // AI SDK 4 used `<provider>.<model>`; the AI Gateway uses `<provider>/<model>`.
  const prefixed = lower.match(/^([a-z0-9-]+)[./]/);
  if (prefixed && KNOWN_PROVIDERS.includes(prefixed[1])) return prefixed[1];
  if (/^(gpt-|o\d|chatgpt-|text-embedding-|dall-e|whisper|tts-)/.test(lower)) return "openai";
  if (lower.startsWith("claude")) return "anthropic";
  if (lower.startsWith("gemini") || lower.startsWith("gemma")) return "google";
  if (/^(mistral|mixtral|codestral|magistral|ministral|pixtral)/.test(lower)) return "mistral";
  if (lower.startsWith("command")) return "cohere";
  if (lower.startsWith("grok")) return "xai";
  if (lower.startsWith("deepseek")) return "deepseek";
  return "generic";
}

/** The value of an optional promise, or undefined if it's missing or rejects. */
async function settle<T>(p: PromiseLike<T> | undefined): Promise<T | undefined> {
  if (!isPromiseLike<T>(p)) return undefined;
  try {
    return await p;
  } catch {
    return undefined;
  }
}

function isPromiseLike<T>(v: unknown): v is PromiseLike<T> {
  return !!v && (typeof v === "object" || typeof v === "function") && typeof (v as PromiseLike<T>).then === "function";
}

/**
 * Factory: wrap a Vercel AI SDK namespace so every call is instrumented.
 *
 * @example
 * ```ts
 * import * as ai from "ai";
 * const wrappedAI = createFlarelogAI(logger, ai);
 *
 * await wrappedAI.generateText({ model: openai("gpt-4o"), prompt: "Hi" });
 * const stream = wrappedAI.streamText({ model: openai("gpt-4o"), prompt: "Hi" });
 * ```
 */
export function createFlarelogAI<T extends AISDKModule>(logger: FlareLog, aiModule: T): T {
  const WRAPPED = new Set(["generateText", "generateObject", "streamText", "streamObject"]);
  return new Proxy(aiModule, {
    get(target, prop) {
      const value = Reflect.get(target, prop);
      if (typeof prop === "string" && WRAPPED.has(prop) && typeof value === "function") {
        return (...args: unknown[]) =>
          withFlarelog((value as (...a: unknown[]) => AISDKStreamResult)(...args), { logger });
      }
      return value;
    },
  });
}

export interface AISDKModule {
  generateText?: (...args: never[]) => Promise<AISDKResult>;
  generateObject?: (...args: never[]) => Promise<AISDKResult>;
  streamText?: (...args: never[]) => unknown;
  streamObject?: (...args: never[]) => unknown;
  [key: string]: unknown;
}
