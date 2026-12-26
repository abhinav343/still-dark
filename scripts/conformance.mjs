// Run the challenge's own checker on all four sites at once.
// Usage: node scripts/conformance.mjs [--env local|prod]
import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serveAll } from "./serve.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const env = process.argv.includes("prod") ? "prod" : "local";
const origins = JSON.parse(await readFile(path.join(ROOT, "config/origins.json"), "utf8"))[env];
const sites = env === "local" ? await serveAll() : [];
const checker = path.join(ROOT, "vendor/agentic-web/conformance/check_site.mjs");
await mkdir(path.join(ROOT, "private"), { recursive: true });
const results = await Promise.all(Object.entries(origins).map(([network, origin]) => new Promise((resolve) => {
  execFile(process.execPath, [checker, `${origin}/`, ...(env === "local" ? ["--local-site"] : [])], { maxBuffer: 1 << 26 }, async (error, stdout, stderr) => {
    await writeFile(path.join(ROOT, `private/conformance-${env}-${network}.log`), stdout + stderr);
    const lines = stdout.split(/\r?\n/);
    resolve({ network, ok: !error, line: lines.findLast((l) => l.startsWith("Result:")) || stderr.trim().slice(-300), notes: lines.filter((l) => /^(FAIL|WARN|REVIEW)\s/.test(l)) });
  });
})));
for (const { server } of sites) { server.close(); server.closeAllConnections(); }
for (const { network, line, notes } of results) console.log([`${network}: ${line}`, ...notes.map((n) => `  ${n}`)].join("\n"));
process.exitCode = results.every((r) => r.ok) ? 0 : 1;
