import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// Supply-chain scanners (Socket, npm audit tooling) flag string code
// generation. It also throws on Cloudflare Workers ("Code generation from
// strings disallowed"), so it must never ship.
function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) && !name.endsWith(".d.ts") ? [path] : [];
  });
}

function stripComments(code: string): string {
  return code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
}

describe("package hygiene", () => {
  const files = sourceFiles(join(__dirname, "..", "src"));

  it("never uses eval or new Function", () => {
    const offenders = files.filter((file) =>
      /\beval\s*\(|new\s+Function\s*\(/.test(stripComments(readFileSync(file, "utf8"))),
    );
    expect(offenders).toEqual([]);
  });

  it("keeps sourcemaps out of the published tarball", () => {
    const pkg = JSON.parse(readFileSync(join(__dirname, "..", "package.json"), "utf8")) as {
      files: string[];
      dependencies?: Record<string, string>;
    };
    expect(pkg.files).toContain("!dist/**/*.map");
    expect(pkg.dependencies ?? {}).toEqual({});
  });

  it("only declares peer dependencies that src actually imports", () => {
    // Scanners count every peer's dependency tree against this package, so
    // an unused peer only adds risk. Type-only imports don't count.
    const pkg = JSON.parse(readFileSync(join(__dirname, "..", "package.json"), "utf8")) as {
      peerDependencies?: Record<string, string>;
    };
    const code = files.map((file) => stripComments(readFileSync(file, "utf8"))).join("\n");
    const unused = Object.keys(pkg.peerDependencies ?? {}).filter((name) => {
      const escaped = name.replace(/[/.]/g, "\\$&");
      return !new RegExp(`^import (?!type )[^;]*from ["']${escaped}(/[^"']*)?["']`, "m").test(code);
    });
    expect(unused).toEqual([]);
  });
});
