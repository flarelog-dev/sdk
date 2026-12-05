/**
 * OpenAI provider matcher.
 *
 * Recognizes calls to:
 *   - api.openai.com/v1/chat/completions       (chat)
 *   - api.openai.com/v1/completions            (legacy completions)
 *   - api.openai.com/v1/embeddings             (embedding)
 *   - api.openai.com/v1/images/generations     (image)
 *   - api.openai.com/v1/audio/*                (audio)
 *   - api.openai.com/v1/moderations            (moderation)
 *   - api.openai.com/v1/responses              (new responses API)
 *
 * Also handles OpenAI-compatible gateways configured via
 * `extraProviderHosts` — Together, Groq, Anyscale, OpenRouter, etc.
 */

import type { ProviderMatcher, AITokenUsage, AIToolCall } from "../types";

const OPENAI_HOSTS = ["api.openai.com", "openai.com"];

export const openaiMatcher: ProviderMatcher = {
  name: "openai",

  match(url, _method) {
    try {
      const u = new URL(url);
      const host = u.host.toLowerCase();
      return OPENAI_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
    } catch {
      return false;
    }
  },

  extractModel(body) {
    if (body && typeof body === "object") {
      const b = body as Record<string, unknown>;
      if (typeof b.model === "string") return b.model;
    }
    return undefined;
  },

  extractOperation(url) {
    try {
      const path = new URL(url).pathname.toLowerCase();
      if (path.includes("/chat/completions")) return "chat";
      if (path.includes("/completions") && !path.includes("/chat/")) return "completion";
      if (path.includes("/embeddings")) return "embedding";
      if (path.includes("/images/")) return "image";
      if (path.includes("/audio/")) return "audio";
      if (path.includes("/moderations")) return "moderation";
      if (path.includes("/responses")) return "chat";
      return "unknown";
    } catch {
      return "unknown";
    }
  },

  parseResponse(body) {
    const result: {
      tokens?: AITokenUsage;
      toolCalls?: AIToolCall[];
      requestId?: string;
      model?: string;
    } = {};

    if (!body || typeof body !== "object") return result;
    const b = body as Record<string, unknown>;

    if (typeof b.model === "string") result.model = b.model;

    // Chat Completions: { prompt_tokens, completion_tokens, prompt_tokens_details, completion_tokens_details }
    // Responses API:    { input_tokens, output_tokens, input_tokens_details, output_tokens_details }
    const tokens = parseUsage(b.usage);
    if (tokens) result.tokens = tokens;

    // Responses API: function calls are items in `output`.
    const outputCalls = toolCallsFromOutput(b.output);
    if (outputCalls) result.toolCalls = outputCalls;

    // tool_calls — appear inside choices[0].message.tool_calls
    if (b.choices && Array.isArray(b.choices) && b.choices.length > 0) {
      const first = b.choices[0] as Record<string, unknown>;
      if (first.message && typeof first.message === "object") {
        const msg = first.message as Record<string, unknown>;
        if (Array.isArray(msg.tool_calls)) {
          result.toolCalls = (msg.tool_calls as Array<Record<string, unknown>>).map((tc) => {
            const fn = tc.function as Record<string, unknown> | undefined;
            const args = typeof fn?.arguments === "string" ? fn.arguments : "";
            return {
              id: typeof tc.id === "string" ? tc.id : undefined,
              name: typeof fn?.name === "string" ? fn.name : "unknown",
              argumentLength: args.length,
              argumentTokens: Math.ceil(args.length / 4),
            };
          });
        }
      }
    }

    return result;
  },

  parseStreamChunk(chunk) {
    if (!chunk || chunk.trim() === "[DONE]") return { done: true };

    try {
      const json = JSON.parse(chunk);
      const result: { tokens?: AITokenUsage; toolCalls?: AIToolCall[]; done?: boolean } = {};

      // Chat Completions sends usage in the final chunk when stream_options.include_usage is true
      const chatTokens = parseUsage(json.usage);
      if (chatTokens) {
        result.tokens = chatTokens;
        result.done = true;
      }

      // Responses API: typed events. Usage arrives once, on the terminal event
      // (`response.completed`, or `response.incomplete` / `response.failed`).
      // Function calls are taken from `response.output_item.done` only, so the
      // terminal event's copy of `output` doesn't count them twice.
      if (typeof json.type === "string") {
        if (RESPONSES_TERMINAL_EVENTS.has(json.type) && json.response && typeof json.response === "object") {
          const tokens = parseUsage((json.response as Record<string, unknown>).usage);
          if (tokens) result.tokens = tokens;
          result.done = true;
        } else if (json.type === "response.output_item.done") {
          const calls = toolCallsFromOutput([json.item]);
          if (calls) result.toolCalls = calls;
        }
      }

      // Tool calls can also appear in stream chunks (delta.tool_calls)
      if (Array.isArray(json.choices) && json.choices.length > 0) {
        const first = json.choices[0] as Record<string, unknown>;
        if (first.delta && typeof first.delta === "object") {
          const delta = first.delta as Record<string, unknown>;
          if (Array.isArray(delta.tool_calls)) {
            result.toolCalls = (delta.tool_calls as Array<Record<string, unknown>>).map((tc) => {
              const fn = tc.function as Record<string, unknown> | undefined;
              const args = typeof fn?.arguments === "string" ? fn.arguments : "";
              return {
                id: typeof tc.id === "string" ? tc.id : undefined,
                name: typeof fn?.name === "string" ? fn.name : "unknown",
                argumentLength: args.length,
                argumentTokens: Math.ceil(args.length / 4),
              };
            });
          }
        }
      }

      return result;
    } catch {
      return undefined;
    }
  },

  parseError(status, body) {
    if (body && typeof body === "object") {
      const b = body as Record<string, unknown>;
      if (b.error && typeof b.error === "object") {
        const err = b.error as Record<string, unknown>;
        const result: { type?: string; message?: string } = {};
        if (typeof err.type === "string") result.type = err.type;
        if (typeof err.message === "string") result.message = err.message;
        return result;
      }
    }
    if (status === 429) return { type: "rate_limit_exceeded", message: "Rate limit exceeded" };
    if (status === 401) return { type: "authentication_error", message: "Invalid API key" };
    if (status === 413) return { type: "context_length_exceeded", message: "Request too large" };
    return undefined;
  },
};

const RESPONSES_TERMINAL_EVENTS = new Set(["response.completed", "response.incomplete", "response.failed"]);

/**
 * Token usage from either OpenAI API shape. Both report inclusive counters:
 * input includes cached tokens and output includes reasoning tokens, which
 * `costFromPrice` accounts for.
 */
function parseUsage(usage: unknown): AITokenUsage | undefined {
  if (!usage || typeof usage !== "object") return undefined;
  const u = usage as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === "number" ? v : undefined);
  const details = (v: unknown) => (v && typeof v === "object" ? (v as Record<string, unknown>) : undefined);

  const tokens: AITokenUsage = {};
  const input = num(u.prompt_tokens) ?? num(u.input_tokens);
  const output = num(u.completion_tokens) ?? num(u.output_tokens);
  const cached = num(details(u.prompt_tokens_details)?.cached_tokens) ?? num(details(u.input_tokens_details)?.cached_tokens);
  const reasoning =
    num(details(u.completion_tokens_details)?.reasoning_tokens) ?? num(details(u.output_tokens_details)?.reasoning_tokens);
  if (input !== undefined) tokens.input = input;
  if (output !== undefined) tokens.output = output;
  if (cached !== undefined) tokens.cachedInput = cached;
  if (reasoning !== undefined) tokens.reasoning = reasoning;
  return tokens;
}

/** Function calls from a Responses API `output` array (`{ type: "function_call", name, arguments, call_id }`). */
function toolCallsFromOutput(output: unknown): AIToolCall[] | undefined {
  if (!Array.isArray(output)) return undefined;
  const calls: AIToolCall[] = [];
  for (const item of output) {
    if (!item || typeof item !== "object") continue;
    const it = item as Record<string, unknown>;
    if (it.type !== "function_call") continue;
    const args = typeof it.arguments === "string" ? it.arguments : "";
    calls.push({
      id: typeof it.call_id === "string" ? it.call_id : typeof it.id === "string" ? it.id : undefined,
      name: typeof it.name === "string" ? it.name : "unknown",
      argumentLength: args.length,
      argumentTokens: Math.ceil(args.length / 4),
    });
  }
  return calls.length > 0 ? calls : undefined;
}

/**
 * Helper to recognize OpenAI-compatible gateways. The user adds entries
 * like `{ pattern: "api.together.xyz", provider: "openai" }` to
 * `AIInstrumentationConfig.extraProviderHosts` and the fetch interceptor
 * routes them through the OpenAI parser.
 *
 * This is exported so the OpenAI matcher can be reused for them.
 */
export function isOpenAICompatibleHost(
  url: string,
  extras?: Array<{ pattern: string | RegExp; provider: string }>
): boolean {
  if (openaiMatcher.match(url, "POST")) return true;
  if (!extras) return false;
  try {
    const host = new URL(url).host.toLowerCase();
    return extras.some((e) => {
      if (e.provider !== "openai") return false;
      if (typeof e.pattern === "string") return host.includes(e.pattern.toLowerCase());
      return e.pattern.test(host);
    });
  } catch {
    return false;
  }
}
