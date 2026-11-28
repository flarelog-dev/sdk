/**
 * Cost attribution for AI calls — who made the call (`userId`) and which
 * product feature it served (`feature`).
 *
 * Totals answer "how much did AI cost this month?". Attribution answers the
 * question that decides margins: "which customer and which feature is
 * spending it?". Every AI call record can carry a `userId` and a `feature`,
 * set from (highest priority first):
 *
 *  1. Explicit options on `wrap()`, `wrapWorkersAI().run()` or `withFlarelog()`.
 *  2. Request headers on the AI call itself — `x-flarelog-user-id` and
 *     `x-flarelog-feature`. The interceptor reads and removes them before the
 *     request leaves, so they never reach the AI provider. Works in every
 *     runtime, including Workers without async context.
 *  3. The ambient context set by `withAIContext()` (needs `AsyncLocalStorage`
 *     on `globalThis` to survive `await`; see the function's docs).
 *  4. The `attribution` resolver passed in the AI config.
 */

import { activeContext, withContext } from "../otel/context";

/** Who and what an AI call should be billed to. */
export interface AIAttribution {
  /** Your end user, customer or tenant ID. Avoid emails and other personal data. */
  userId?: string;
  /** Product feature that made the call, e.g. "chat", "summarize", "onboarding". */
  feature?: string;
}

/** Request header the fetch interceptor reads (and strips) for `userId`. */
export const AI_USER_HEADER = "x-flarelog-user-id";
/** Request header the fetch interceptor reads (and strips) for `feature`. */
export const AI_FEATURE_HEADER = "x-flarelog-feature";

/** Longest value kept, so a bad ID can't bloat every log line. */
const MAX_VALUE_LENGTH = 128;

const ATTRIBUTION_KEY = Symbol.for("flarelog.ai.attribution");

type Resolver = () => AIAttribution | undefined;
let globalResolver: Resolver | undefined;

/** @internal Called by `instrumentFetch()` with the `attribution` config option. */
export function setAttributionResolver(resolver: Resolver | undefined): void {
  globalResolver = resolver;
}

function clean(value: unknown): string | undefined {
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  const s = String(value).trim();
  if (!s) return undefined;
  return s.length > MAX_VALUE_LENGTH ? s.slice(0, MAX_VALUE_LENGTH) : s;
}

function normalize(a: AIAttribution | undefined | null): AIAttribution {
  if (!a || typeof a !== "object") return {};
  const out: AIAttribution = {};
  const userId = clean(a.userId);
  const feature = clean(a.feature);
  if (userId) out.userId = userId;
  if (feature) out.feature = feature;
  return out;
}

/**
 * Run `fn` with an attribution that every AI call inside it inherits.
 * Nested calls merge: an inner `feature` keeps the outer `userId`.
 *
 * Context survives `await` only where `globalThis.AsyncLocalStorage` exists
 * (Node.js, Vercel, Bun, Deno; Cloudflare Workers with the `nodejs_als` or
 * `nodejs_compat` flag and `globalThis.AsyncLocalStorage` set). Elsewhere it
 * only covers synchronous code — pass the `x-flarelog-user-id` /
 * `x-flarelog-feature` headers on the AI call instead.
 *
 * @example
 * ```ts
 * app.post("/chat", (req, res) =>
 *   withAIContext({ userId: req.user.id, feature: "chat" }, async () => {
 *     const reply = await openai.chat.completions.create({ ... });
 *     res.json(reply);
 *   })
 * );
 * ```
 */
export function withAIContext<T>(attribution: AIAttribution, fn: () => T): T {
  const parent = activeContext();
  const merged: AIAttribution = {
    ...(parent.get(ATTRIBUTION_KEY) as AIAttribution | undefined),
    ...normalize(attribution),
  };
  const ctx = new Map(parent);
  ctx.set(ATTRIBUTION_KEY, merged);
  return withContext(ctx, fn);
}

/** The attribution active at this point (from `withAIContext`), if any. */
export function getAIContext(): AIAttribution | undefined {
  const a = activeContext().get(ATTRIBUTION_KEY) as AIAttribution | undefined;
  return a && (a.userId || a.feature) ? { ...a } : undefined;
}

/**
 * Merge every attribution source for one call. Earlier arguments win.
 * The ambient context and the configured resolver are always consulted last.
 */
export function resolveAttribution(...sources: Array<AIAttribution | undefined>): AIAttribution {
  let fromResolver: AIAttribution = {};
  if (globalResolver) {
    try {
      fromResolver = normalize(globalResolver());
    } catch {
      // A throwing resolver must never break the caller's AI request.
    }
  }
  const ordered = [...sources.map(normalize), normalize(getAIContext()), fromResolver];
  const out: AIAttribution = {};
  for (const s of ordered) {
    if (!out.userId && s.userId) out.userId = s.userId;
    if (!out.feature && s.feature) out.feature = s.feature;
  }
  return out;
}

/** Copy `userId` / `feature` onto a record, leaving it untouched when empty. */
export function applyAttribution<R extends AIAttribution>(record: R, attribution: AIAttribution): R {
  if (attribution.userId) record.userId = attribution.userId;
  if (attribution.feature) record.feature = attribution.feature;
  return record;
}

/**
 * Read the attribution headers off an outgoing request and return a
 * `RequestInit` without them, so they are never sent to the AI provider.
 * Returns the original `init` unchanged when neither header is present.
 */
export function takeAttributionHeaders(
  input: RequestInfo | URL,
  init: RequestInit | undefined
): { attribution: AIAttribution; init: RequestInit | undefined } {
  const source = init?.headers ?? (typeof Request !== "undefined" && input instanceof Request ? input.headers : undefined);
  if (!source) return { attribution: {}, init };

  let headers: Headers;
  try {
    headers = new Headers(source);
  } catch {
    return { attribution: {}, init };
  }
  if (!headers.has(AI_USER_HEADER) && !headers.has(AI_FEATURE_HEADER)) {
    return { attribution: {}, init };
  }

  const attribution = normalize({
    userId: headers.get(AI_USER_HEADER) ?? undefined,
    feature: headers.get(AI_FEATURE_HEADER) ?? undefined,
  });
  headers.delete(AI_USER_HEADER);
  headers.delete(AI_FEATURE_HEADER);
  return { attribution, init: { ...init, headers } };
}
