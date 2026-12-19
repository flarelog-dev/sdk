// From a checkout, run npm run build, then node examples/ai-budgets.mjs
// Optionally supply a JSON file with calls or an exported FlareLog log array.
import { readFileSync } from "node:fs";
import { simulateAIBudgets } from "@flarelog/sdk";

const calls = process.argv[2]
  ? JSON.parse(readFileSync(process.argv[2], "utf8"))
  : [
      ["acme", "research", 9],
      ["birch", "chat", 10],
      ["acme", "research", 6],
      ["birch", "chat", 2],
      ["acme", "summarize", 4],
    ].map(([userId, feature, costUsd], day) => ({
      userId, feature, costUsd, plan: "pro", timestamp: Date.UTC(2026, 4, day + 1),
    }));

for (const monthlyUsd of [10, 15, 20]) {
  const report = simulateAIBudgets(calls, { pro: { monthlyUsd } });
  console.log(`\n$${monthlyUsd}/month · Pro · ${report.affectedCustomers} customers affected`);
  console.table(report.periods);
  console.log("Excluded calls", report.skipped, "Ignored rows", report.ignoredRows);
}
