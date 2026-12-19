// npm run build && node examples/ai-run-guard.mjs
// A data URL supplies a local JSON response, so no provider or account is needed.
import { AIRunLimitError, createAIRunGuard, flarelog } from "@flarelog/sdk";

const logger = flarelog({ transports: [{ type: "console" }], beforeSend: () => false });
const reply = { model: "demo", usage: { prompt_tokens: 1000, completion_tokens: 500 } };
const url = "data:application/json," + encodeURIComponent(JSON.stringify(reply));

try {
  const run = createAIRunGuard(logger, {
    maxCalls: 10,
    maxCostUsd: 0.04,
    priceOverrides: { demo: { input: 10, output: 20 } },
  });
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await run.fetch(url, { method: "POST", body: JSON.stringify({ model: "demo" }) });
      await response.json();
      console.log("Completed attempt", attempt, "· USD spent", run.snapshot().costUsd);
    } catch (error) {
      if (!(error instanceof AIRunLimitError)) throw error;
      console.log("Blocked attempt", attempt, "·", error.reason);
      break;
    }
  }

  const tools = createAIRunGuard(logger, { maxCalls: 10, maxRepeatedToolCalls: 2 });
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      tools.checkTool("search", "page-1");
      console.log("Allowed search", attempt);
    } catch (error) {
      if (!(error instanceof AIRunLimitError)) throw error;
      console.log("Blocked search", attempt, "·", error.reason);
      break;
    }
  }
} finally {
  await logger.destroy();
}
