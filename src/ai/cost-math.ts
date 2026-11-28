/**
 * Cost arithmetic — USD for one AI call from a known price entry.
 *
 * Kept apart from the bundled price table (`cost-table.ts`) so the fetch
 * interceptor can price calls with the user's `priceOverrides` without
 * pulling the whole table into every app's bundle.
 */

import type { AITokenUsage, AIProvider, AIOperation, PriceEntry } from "./types";

/**
 * USD cost of a call at `price` (USD per 1M tokens). Returns `undefined` for
 * image operations and for calls with no tokens at all.
 */
export function costFromPrice(
  price: PriceEntry,
  provider: AIProvider,
  usage: AITokenUsage,
  operation: AIOperation,
  multiplier = 1
): number | undefined {
  if (operation === "image") return undefined;

  // Per-1M-token rate → per-token rate. Divide by 1_000_000.
  const PER_MILLION = 1_000_000;

  let cost = 0;

  const cachedInput = usage.cachedInput ?? 0;
  const cacheCreation = usage.cacheCreationInput ?? 0;
  const reasoning = usage.reasoning ?? 0;

  // OpenAI-style providers (including OpenAI-compatible gateways and the
  // catalog providers, which all reuse the OpenAI parser) report INCLUSIVE
  // counters: `prompt_tokens` already contains `cached_tokens`, and
  // `completion_tokens` already contains `reasoning_tokens`. Billing both
  // the total and the subset would double-count. Anthropic reports
  // DISJOINT counters (`input_tokens` excludes cache_read/cache_creation,
  // and there is no separate reasoning field), so no subtraction applies.
  const inclusive = provider !== "anthropic";
  const freshInput = Math.max(0, (usage.input ?? 0) - (inclusive ? cachedInput : 0));
  const plainOutput = Math.max(0, (usage.output ?? 0) - (inclusive ? reasoning : 0));

  cost += (freshInput * price.input) / PER_MILLION;

  if (cachedInput > 0 && price.cachedInput !== undefined) {
    cost += (cachedInput * price.cachedInput) / PER_MILLION;
  } else if (cachedInput > 0) {
    // Provider returned cached tokens but we don't have a cached rate —
    // fall back to the regular input rate (conservative: slight overcount).
    cost += (cachedInput * price.input) / PER_MILLION;
  }

  if (cacheCreation > 0 && price.cacheCreationInput !== undefined) {
    cost += (cacheCreation * price.cacheCreationInput) / PER_MILLION;
  } else if (cacheCreation > 0) {
    // No cache-write rate defined — bill at 1.25× input (Anthropic default).
    cost += (cacheCreation * price.input * 1.25) / PER_MILLION;
  }

  // Output tokens — excluding reasoning tokens for inclusive providers
  // (reasoning is a subset of `output` and billed separately below).
  if (plainOutput > 0) {
    cost += (plainOutput * price.output) / PER_MILLION;
  }

  // Reasoning tokens — billed at output rate by default, but o1/o3 series
  // has explicit reasoning rates.
  if (reasoning > 0) {
    const reasoningRate = price.reasoning ?? price.output;
    cost += (reasoning * reasoningRate) / PER_MILLION;
  }

  // Apply multiplier
  cost *= multiplier;

  // Don't emit a $0 cost when there were genuinely no tokens — that's noise.
  if (cost === 0 && freshInput === 0 && plainOutput === 0 && cachedInput === 0 && reasoning === 0 && cacheCreation === 0) {
    return undefined;
  }

  // Round to 8 decimal places to kill float noise.
  return Math.round(cost * 1e8) / 1e8;
}

/**
 * Find a user-supplied price for `model` (case-insensitive, also without a
 * "provider/" prefix). Never consults the bundled table.
 */
export function lookupOverride(
  model: string,
  overrides: Record<string, PriceEntry> | undefined
): PriceEntry | undefined {
  if (!overrides) return undefined;
  const key = model.toLowerCase().trim();
  const slash = key.indexOf("/");
  const stripped = slash > 0 && slash < key.length - 1 ? key.slice(slash + 1) : undefined;
  for (const [k, v] of Object.entries(overrides)) {
    const name = k.toLowerCase().trim();
    if (name === key || (stripped !== undefined && name === stripped)) return v;
  }
  return undefined;
}
