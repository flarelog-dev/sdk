// Match costFromPrice's eight decimal places. Floating-point addition can
// otherwise allow one extra request when spend exactly reaches a limit.
export const USD_SCALE = 1e8;

export function usdUnits(usd: number | undefined): number | undefined {
  if (typeof usd !== "number" || usd < 0) return undefined;
  const value = Math.round(usd * USD_SCALE);
  return Number.isSafeInteger(value) && (value > 0 || usd === 0) ? value : undefined;
}
