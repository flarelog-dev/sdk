import type { AIAttribution } from "./attribution";
import { usdUnits, USD_SCALE as SCALE } from "./usd";

/** A completed call. Use an ISO 8601 timestamp with a timezone or Unix milliseconds. */
export interface AIBudgetCall extends AIAttribution {
  timestamp: string | number;
  costUsd?: number;
}

/** SDK beforeSend entry, project log export, or a row from the AI calls endpoint. */
export interface AIBudgetRow {
  timestamp?: string | number;
  _time?: string;
  metadata?: unknown;
  record?: unknown;
}

type Rows = readonly (AIBudgetCall | AIBudgetRow)[];
export type AIBudgetInput = Rows | { calls: Rows; count?: number; limit?: number } | { logs: Rows };

/** Each plan grants each customer a separate allowance per UTC calendar month. */
export type AIBudgets = Readonly<Record<string, { readonly monthlyUsd: number }>>;

export interface AIBudgetPeriod {
  userId: string;
  plan: string;
  month: string;
  monthlyUsd: number;
  calls: number;
  costUsd: number;
  blockedCalls: number;
  blockedCostUsd: number;
  firstBlockedAt?: string;
  firstBlockedFeature?: string;
}

export interface AIBudgetReport {
  /** Totals cover only priced calls assigned to configured plans. */
  calls: number;
  costUsd: number;
  blockedCalls: number;
  blockedCostUsd: number;
  affectedCustomers: number;
  periods: AIBudgetPeriod[];
  /** Non-AI logs or unreadable rows, excluded before attribution and pricing. */
  ignoredRows: number;
  /** Each excluded record counts under exactly one reason. */
  skipped: { unattributed: number; unconfiguredPlan: number; unpriced: number; invalidTimestamp: number };
}

function objectOf(value: unknown): Record<string, unknown> | undefined {
  if (typeof value === "string") {
    try { value = JSON.parse(value); } catch { return undefined; }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  return value as Record<string, unknown>;
}

function tag(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

/** Select only budget fields. Both metadata and its nested record may be JSON strings. */
export function aiBudgetCallFromLog(entry: AIBudgetRow): AIBudgetCall | undefined {
  const meta = objectOf(entry.metadata);
  if (entry.record === undefined && meta?.["flarelog.kind"] !== "ai_call") return undefined;
  const record = objectOf(entry.record ?? meta?.["flarelog.ai.record"]);
  if (!record && !meta) return undefined;
  const cost = record?.costUsd ?? meta?.["flarelog.ai.cost_usd"];
  return {
    timestamp: entry.timestamp ?? entry._time ?? "",
    userId: tag(record?.userId ?? meta?.["flarelog.ai.user_id"]),
    plan: tag(record?.plan ?? meta?.["flarelog.ai.plan"]),
    feature: tag(record?.feature ?? meta?.["flarelog.ai.feature"]),
    costUsd: typeof cost === "number" ? cost : undefined,
  };
}

function timeOf(timestamp: AIBudgetCall["timestamp"]): number {
  if (typeof timestamp === "number") return new Date(timestamp).getTime();
  // Reject local wall times so a replay never depends on the host's timezone.
  if (typeof timestamp !== "string" || !/T.*(?:Z|[+-]\d\d:\d\d)$/i.test(timestamp)) return NaN;
  return Date.parse(timestamp);
}

/**
 * Replay calls in completion order. The call that reaches or crosses the
 * allowance goes through. All later calls in that period would be blocked.
 * No network access, shared state, or live enforcement.
 */
export function simulateAIBudgets(input: AIBudgetInput, budgets: AIBudgets): AIBudgetReport {
  const rows: Rows = "calls" in input ? input.calls : "logs" in input ? input.logs : input;
  if (!Array.isArray(rows)) throw new TypeError("Expected an array of calls or logs");
  const limits = new Map<string, number>();
  for (const [plan, budget] of Object.entries(budgets)) {
    const limit = usdUnits(budget?.monthlyUsd);
    if (!plan.trim() || limit === undefined) throw new RangeError(`Invalid monthly AI budget for "${plan}"`);
    limits.set(plan, limit);
  }

  const skipped = { unattributed: 0, unconfiguredPlan: 0, unpriced: 0, invalidTimestamp: 0 };
  let ignoredRows = 0;
  const ordered = [];
  for (const row of rows) {
    if (!row || typeof row !== "object" || Array.isArray(row)) {
      ignoredRows++;
      continue;
    }
    const call = "record" in row || "metadata" in row
      ? aiBudgetCallFromLog(row)
      : row as AIBudgetCall;
    if (!call) {
      ignoredRows++;
      continue;
    }
    const { userId, plan } = call;
    if (typeof userId !== "string" || !userId.trim() || typeof plan !== "string" || !plan.trim()) {
      skipped.unattributed++;
      continue;
    }
    const limit = limits.get(plan);
    if (limit === undefined) {
      skipped.unconfiguredPlan++;
      continue;
    }
    const time = timeOf(call.timestamp);
    if (!Number.isFinite(time)) {
      skipped.invalidTimestamp++;
      continue;
    }
    const cost = usdUnits(call.costUsd);
    if (cost === undefined) {
      skipped.unpriced++;
      continue;
    }
    ordered.push({ userId, plan, feature: tag(call.feature), limit, time, cost });
  }
  ordered.sort((a, b) => a.time - b.time);

  const periods = new Map<string, AIBudgetPeriod>();
  const affected = new Set<string>();
  let total = 0;
  let blocked = 0;
  let blockedCalls = 0;
  for (const { userId, plan, feature, time, cost, limit } of ordered) {
    total += cost;
    if (!Number.isSafeInteger(total)) throw new RangeError("AI cost total exceeds safe precision");
    const timestamp = new Date(time).toISOString();
    const month = timestamp.slice(0, 7);
    const key = JSON.stringify([userId, plan, month]);
    let period = periods.get(key);
    if (!period) {
      period = {
        userId, plan, month, monthlyUsd: limit / SCALE,
        calls: 0, costUsd: 0, blockedCalls: 0, blockedCostUsd: 0,
      };
      periods.set(key, period);
    }
    // The historical total is monotonic, so once over budget this period
    // stays blocked. Keep both accumulators in integer units until return.
    if (period.costUsd >= limit) {
      if (!period.blockedCalls) {
        period.firstBlockedAt = timestamp;
        if (feature) period.firstBlockedFeature = feature;
      }
      affected.add(userId);
      blockedCalls++;
      blocked += cost;
      period.blockedCalls++;
      period.blockedCostUsd += cost;
    }
    period.calls++;
    period.costUsd += cost;
  }
  for (const period of periods.values()) {
    period.costUsd /= SCALE;
    period.blockedCostUsd /= SCALE;
  }
  return {
    calls: ordered.length, costUsd: total / SCALE, blockedCalls, blockedCostUsd: blocked / SCALE,
    affectedCustomers: affected.size, periods: [...periods.values()], skipped, ignoredRows,
  };
}
