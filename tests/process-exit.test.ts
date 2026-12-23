/**
 * A script that uses the SDK must exit on its own once its work is done, and
 * still send its last logs. Only a real child process can show that.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { build } from "esbuild";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

let dir: string;
let sdkUrl: string;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "flarelog-exit-"));
  const outfile = join(dir, "sdk.mjs");
  await build({
    entryPoints: [fileURLToPath(new URL("../src/index.ts", import.meta.url))],
    bundle: true,
    outfile,
    format: "esm",
    platform: "node",
    logLevel: "silent",
    define: { __FLARELOG_SDK_VERSION__: '"test"' },
  });
  sdkUrl = pathToFileURL(outfile).href;
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** Runs `body` in its own Node process, killing it after `limitMs`. */
async function runScript(body: string, opts: { limitMs: number; respond?: boolean }) {
  let received = "";
  const server = createServer((req, res) => {
    req.on("data", (chunk) => { received += chunk; });
    req.on("end", () => { if (opts.respond !== false) res.end("{}"); });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

  try {
    const endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const code = `
      import { flarelog } from ${JSON.stringify(sdkUrl)};
      const create = () => flarelog({ apiKey: "fl_test", endpoint: ${JSON.stringify(endpoint)} });
      ${body}`;
    const child = spawn(process.execPath, ["--input-type=module", "-e", code], {
      stdio: ["ignore", "pipe", "ignore"],
    });
    let stdout = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });

    const result = await new Promise<{ hung: boolean; code: number | null }>((resolve, reject) => {
      let hung = false;
      const killer = setTimeout(() => { hung = true; child.kill(); }, opts.limitMs);
      child.on("error", reject);
      child.on("close", (exitCode) => {
        clearTimeout(killer);
        resolve({ hung, code: exitCode });
      });
    });
    return { ...result, received, stdout };
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

describe.concurrent("Node process exit", () => {
  it("exits on its own and sends the last log", async () => {
    const result = await runScript(`create().info("last-log");`, { limitMs: 10_000 });
    expect(result).toMatchObject({ hung: false, code: 0 });
    expect(result.received).toContain("last-log");
  }, 20_000);

  it("exits when the backend accepts the request but never answers", async () => {
    // Two 5s request timeouts, then exit. The flush timer must not keep
    // queueing retries while the final flush is waiting.
    const result = await runScript(`create().info("last-log");`, { limitMs: 25_000, respond: false });
    expect(result).toMatchObject({ hung: false, code: 0 });
  }, 35_000);

  it("removes its exit listeners on destroy()", async () => {
    const result = await runScript(
      `for (let i = 0; i < 3; i++) {
        const logger = create();
        const during = process.listenerCount("beforeExit");
        await logger.destroy();
        console.log("listeners", during > 0, process.listenerCount("beforeExit"));
      }`,
      { limitMs: 10_000 },
    );
    expect(result).toMatchObject({ hung: false, code: 0 });
    expect(result.stdout.trim().split(/\r?\n/)).toEqual(Array(3).fill("listeners true 0"));
  }, 20_000);
});
