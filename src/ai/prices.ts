/**
 * Opt-in AI price table: `@flarelog/sdk/ai/prices`.
 *
 * FlareLog prices every AI call on ingest with an up-to-date table, so the
 * SDK no longer bundles one by default. Import from here when you want a
 * cost computed in your app, e.g. to send it to another OTLP backend:
 *
 * ```ts
 * import { computeCost } from "@flarelog/sdk/ai/prices";
 * const logger = flarelog({ ai: { pricing: computeCost } });
 * ```
 *
 * All prices are USD per 1,000,000 tokens, generated from the opencode.ai
 * model catalog (`npm run update-prices`).
 */

export { computeCost, formatCost } from "./cost";
export { costFromPrice } from "./cost-math";
export { lookupPrice, PRICE_TABLE, PROVIDER_FALLBACK, PRICE_TABLE_UPDATED_AT } from "./cost-table";
export type { PriceEntry } from "./types";
