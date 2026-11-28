/**
 * Cost attribution for AI calls — who made the call (`userId`), which product
 * feature it served (`feature`) and which subscription plan the customer is
 * on (`plan`).
 *
 * Totals answer "how much did AI cost this month?". Attribution answers the
 * questions that decide margins: "which customer and which feature is
 * spending it?" and, with `plan`, "does this customer cost more than they
 * pay?" (FlareLog compares the cost with the plan's price, which you set once
 * in the dashboard). Each field is set from (highest priority first):
 *
 *  1. Explicit options on `wrap()`, `wrapWorkersAI().run()` or `withFlarelog()`.
 *  2. Request headers on the AI call itself — `x-flarelog-user-id`,
 *     `x-flarelog-feature` and `x-flarelog-plan`. The interceptor reads and
 *     removes them before the request leaves, so they never reach the AI
 *     provider. Works in every runtime, including Workers without async context.
 *  3. The ambient context set by `withAIContext()` (needs an AsyncLocalStorage
 *     to survive `await`; see the function's docs).
 *  4. The `attribution` resolver passed in the AI config.
 */

import { activeContext, withContext } from "../otel/context";

/** Who and what an AI call should be billed to. */
export interface AIAttribution {
  /** Your end user, customer or tenant ID. Avoid emails and other personal data. */
  userId?: string;
  /** Product feature that made the call, e.g. "chat", "summarize", "onboarding". */
  feature?: string;
  /** The customer's subscription plan, e.g. "free", "pro", "team". */
  plan?: string;
}

/** Request header the fetch interceptor reads (and strips) for `userId`. */
export const AI_USER_HEADER = "x-flarelog-user-id";
/** Request header the fetch interceptor reads (and strips) for `feature`. */
export const AI_FEATURE_HEADER = "x-flarelog-feature";
/** Request header the fetch interceptor reads (and strips) for `plan`. */
export const AI_PLAN_HEADER = "x-flarelog-plan";

const FIELDS = ["userId", "feature", "plan"] as const;
const HEADERS: Record<(typeof FIELDS)[number], string> = {
  userId: AI_USER_HEADER,
  feature: AI_FEATURE_HEADER,
  plan: AI_PLAN_HEADER,
};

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
  for (const field of FIELDS) {
    const value = clean(a[field]);
    if (value) out[field] = value;
  }
  return out;
}

function isEmpty(a: AIAttribution): boolean {
  return FIELDS.every((field) => !a[field]);
}

/**
 * Run `fn` with an attribution that every AI call inside it inherits.
 * Nested calls merge: an inner `feature` keeps the outer `userId` and `plan`.
 *
 * Context survives `await` where an AsyncLocalStorage is available (Node.js
 * 20.16+ / 22.3+, Vercel, Bun, Deno, Cloudflare Workers with `nodejs_compat`).
 * Elsewhere it only covers synchronous code — pass the `x-flarelog-*`
 * headers on the AI call instead.
 *
 * @example
 * ```ts
 * app.post("/chat", (req, res) =>
 *   withAIContext({ userId: req.user.id, plan: req.user.plan, feature: "chat" }, async () => {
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
  return a && !isEmpty(a) ? { ...a } : undefined;
}

/**
 * Merge every attribution source for one call. Earlier arguments win, field
 * by field. The ambient context and the configured resolver come last.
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
    for (const field of FIELDS) {
      if (!out[field] && s[field]) out[field] = s[field];
    }
  }
  return out;
}

/** Copy the attribution onto a record, leaving empty fields untouched. */
export function applyAttribution<R extends AIAttribution>(record: R, attribution: AIAttribution): R {
  for (const field of FIELDS) {
    if (attribution[field]) record[field] = attribution[field];
  }
  return record;
}

/**
 * Read the attribution headers off an outgoing request and return a
 * `RequestInit` without them, so they are never sent to the AI provider.
 * Returns the original `init` unchanged when no attribution header is present.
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
  if (!FIELDS.some((field) => headers.has(HEADERS[field]))) {
    return { attribution: {}, init };
  }

  const raw: AIAttribution = {};
  for (const field of FIELDS) {
    raw[field] = headers.get(HEADERS[field]) ?? undefined;
    headers.delete(HEADERS[field]);
  }
  return { attribution: normalize(raw), init: { ...init, headers } };
}
