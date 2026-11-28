/**
 * Cost calculator — converts a token-usage record + model name into USD.
 *
 * Zero-allocation, zero-dependency. Pure function. Safe to call from hot
 * paths and Workers (no global state, no async).
 */

import type { AITokenUsage, AIProvider, AIOperation } from "./types";
import { lookupPrice } from "./cost-table";
import { costFromPrice } from "./cost-math";

/**
 * Compute the USD cost of a single AI call.
 *
 * Returns `undefined` when:
 * - the model is unknown AND the provider has no fallback (shouldn't happen
 *   since we always define a fallback, but defensive)
 * - all token fields are zero/undefined (no point emitting a $0.0000 cost)
 *
 * The result is rounded to 8 decimal places to avoid float-precision noise
 * in dashboards (e.g. 0.0001234000000001 → 0.00012340).
 *
 * Counter semantics: for OpenAI-style providers, `usage.input` (prompt_tokens)
 * INCLUDES `usage.cachedInput`, and `usage.output` (completion_tokens) INCLUDES
 * `usage.reasoning` — the subsets are subtracted before billing so tokens are
 * never charged twice. Anthropic reports disjoint counters and is billed as-is.
 *
 * @param model   Model name as returned by the provider.
 * @param provider Provider name (for fallback price lookup).
 * @param usage   Token usage breakdown.
 * @param operation Operation type. Image ops use per-image pricing, not per-token.
 * @param overrides Optional user-provided price overrides.
 * @param multiplier Multiplier applied to the final cost (default 1.0).
 */
export function computeCost(
  model: string,
  provider: AIProvider,
  usage: AITokenUsage,
  operation: AIOperation,
  overrides?: Record<string, import("./types").PriceEntry>,
  multiplier = 1
): number | undefined {
  // Image operations don't fit the per-token model — bail out and let the
  // caller attach the per-image cost directly if they want.
  if (operation === "image") return undefined;

  const price = lookupPrice(model, provider, overrides);
  if (!price) return undefined;
  return costFromPrice(price, provider, usage, operation, multiplier);
}

/**
 * Format a cost as a human-readable USD string.
 * e.g. 0.0001234 → "$0.00012", 1.5 → "$1.50", 0 → "$0.00"
 *
 * Used for log messages and console output. The dashboard does its own
 * formatting — this is just for human-facing strings.
 */
export function formatCost(usd: number | undefined): string {
  if (usd === undefined) return "—";
  if (usd === 0) return "$0.00";
  if (usd < 0.01) return `$${usd.toFixed(5)}`;
  if (usd < 1) return `$${usd.toFixed(4)}`;
  return `$${usd.toFixed(2)}`;
}
