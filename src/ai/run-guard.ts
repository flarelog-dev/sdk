import type { FlareLog } from "../client";
import { fetchForRun } from "./fetch-interceptor";
import type { AIInstrumentationConfig } from "./types";
import { USD_SCALE, usdUnits } from "./usd";

export interface AIRunOptions extends Pick<AIInstrumentationConfig,
  "pricing" | "priceOverrides" | "costMultiplier" | "extraProviderHosts" | "propagateTrace"> {
  /** Maximum upstream attempts, including failures and retries. */
  maxCalls: number;
  /** Stop before the next request once completed spend reaches this amount. */
  maxCostUsd?: number;
  /** Stop after this many consecutive HTTP or network failures. */
  maxConsecutiveFailures?: number;
  /** Number of consecutive identical tool invocations allowed by checkTool. */
  maxRepeatedToolCalls?: number;
}

export type AIRunStopReason = "max_calls" | "max_cost" | "unpriced" | "failures" | "tool_loop";

export class AIRunLimitError extends Error {
  constructor(readonly reason: AIRunStopReason | "pending_cost") {
    super(`FlareLog AI run blocked: ${reason}`);
    this.name = "AIRunLimitError";
  }
}

export interface AIRunGuard {
  /** Pass to an AI provider client in place of its usual fetch function. */
  fetch: typeof fetch;
  /** Call just before executing a tool. Use a stable, non-sensitive key for the input and progress. */
  checkTool(name: string, inputKey: string): void;
  /** Wait for current requests, including their streaming telemetry, to finish. */
  settled(): Promise<void>;
  snapshot(): {
    calls: number;
    costUsd: number;
    unpricedCalls: number;
    consecutiveFailures: number;
    pending: number;
    stopReason?: AIRunStopReason;
  };
}

function validCount(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

/** Create once per agent execution. No process-wide counters or persistent state. */
export function createAIRunGuard(logger: FlareLog, options: AIRunOptions): AIRunGuard {
  const { maxCalls, maxCostUsd, maxConsecutiveFailures, maxRepeatedToolCalls } = options;
  if (!validCount(maxCalls) ||
      (maxConsecutiveFailures !== undefined && !validCount(maxConsecutiveFailures)) ||
      (maxRepeatedToolCalls !== undefined && !validCount(maxRepeatedToolCalls))) {
    throw new RangeError("AI run count limits must be positive integers");
  }
  const limit = usdUnits(maxCostUsd);
  if (maxCostUsd !== undefined && limit === undefined) throw new RangeError("Invalid maxCostUsd");
  if (limit && !options.pricing && !options.priceOverrides) {
    throw new TypeError("maxCostUsd requires local pricing or priceOverrides");
  }

  // Pick fields explicitly. A wider configuration passed from JS must never
  // sample away accounting or silently turn on prompt capture.
  const { pricing, priceOverrides, costMultiplier, extraProviderHosts, propagateTrace } = options;
  const config = { pricing, priceOverrides, costMultiplier, extraProviderHosts, propagateTrace };
  const pending = new Set<Promise<void>>();
  let calls = 0;
  let spent = 0;
  let unpricedCalls = 0;
  let consecutiveFailures = 0;
  let stopped: AIRunStopReason | undefined = limit === 0 ? "max_cost" : undefined;
  let lastTool: string | undefined;
  let lastKey: string | undefined;
  let repeats = 0;

  function stopReason(): AIRunStopReason | undefined {
    return stopped ?? (calls >= maxCalls ? "max_calls" : undefined);
  }

  return {
    async fetch(input, init) {
      const reason = stopReason();
      if (reason) throw new AIRunLimitError(reason);
      // A parallel request cannot know the cost of an unfinished stream.
      if (limit !== undefined && pending.size) throw new AIRunLimitError("pending_cost");
      calls++;
      let resolve!: () => void;
      const done = new Promise<void>(finish => { resolve = finish; });
      pending.add(done);
      function settle(costUsd: number | undefined, failed: boolean) {
        if (!pending.delete(done)) return;
        consecutiveFailures = failed ? consecutiveFailures + 1 : 0;
        if (maxConsecutiveFailures && consecutiveFailures >= maxConsecutiveFailures) {
          stopped ??= "failures";
        }
        const cost = usdUnits(costUsd);
        if (cost === undefined || !Number.isSafeInteger(spent + cost)) {
          unpricedCalls++;
          if (limit !== undefined) stopped ??= "unpriced";
        } else {
          spent += cost;
          if (limit !== undefined && spent >= limit) stopped ??= "max_cost";
        }
        resolve();
      }
      try {
        return await fetchForRun(logger, config, input, init, settle);
      } catch (error) {
        settle(undefined, true);
        throw error;
      }
    },
    checkTool(name, inputKey) {
      if (stopped) throw new AIRunLimitError(stopped);
      if (!maxRepeatedToolCalls) return;
      repeats = name === lastTool && inputKey === lastKey ? repeats + 1 : 1;
      lastTool = name;
      lastKey = inputKey;
      if (repeats > maxRepeatedToolCalls) {
        stopped = "tool_loop";
        throw new AIRunLimitError(stopped);
      }
    },
    async settled() {
      await Promise.all(pending);
    },
    snapshot() {
      return { calls, costUsd: spent / USD_SCALE, unpricedCalls, consecutiveFailures,
        pending: pending.size, stopReason: stopReason() };
    },
  };
}
