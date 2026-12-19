/**
 * The price table is ~100 KB of the SDK. FlareLog prices AI calls on ingest,
 * so it must only end up in an app that imports "@flarelog/sdk/ai/prices".
 */
import { describe, it, expect } from "vitest";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const src = (p: string) => fileURLToPath(new URL(`../src/${p}`, import.meta.url));

async function bundle(contents: string): Promise<string> {
  const out = await build({
    stdin: { contents, resolveDir: src("."), loader: "ts" },
    bundle: true,
    write: false,
    minify: true,
    format: "esm",
    platform: "neutral",
    logLevel: "silent",
    define: { __FLARELOG_SDK_VERSION__: '"test"' },
  });
  return out.outputFiles[0].text;
}

// A model id only the price table contains.
const TABLE_MARKER = "gpt-4o-mini";

describe("price table stays out of default bundles", () => {
  it("is not bundled by the logger with AI instrumentation on", async () => {
    const code = await bundle(`import { flarelog } from "./index"; flarelog({ ai: true }).info("x");`);
    expect(code).not.toContain(TABLE_MARKER);
  });

  it("is not bundled by the AI wrappers", async () => {
    const code = await bundle(
      `import { wrapWorkersAI, withAIContext, flarelogAI } from "./ai/index"; console.log(wrapWorkersAI, withAIContext, flarelogAI);`
    );
    expect(code).not.toContain(TABLE_MARKER);
  });

  it("is bundled when the prices entry point is used", async () => {
    const code = await bundle(`import { computeCost } from "./ai/prices"; console.log(computeCost);`);
    expect(code).toContain(TABLE_MARKER);
  });

  it("keeps the guard and simulator independent of the price table", async () => {
    const code = await bundle(
      `import { createAIRunGuard, simulateAIBudgets } from "./index"; console.log(createAIRunGuard, simulateAIBudgets);`
    );
    expect(code).not.toContain(TABLE_MARKER);
  });
});
