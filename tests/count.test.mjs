// The page shows numbers from `npm run study`. This keeps the two the same.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { promisify } from "node:util";

const root = new URL("../", import.meta.url);

test("the counts on the page are the ones the study finds", async () => {
  const { stdout } = await promisify(execFile)(process.execPath, ["scripts/study.mjs"], { cwd: root });
  const html = await readFile(new URL("src/ui/index.html", root), "utf8");
  const find = (pattern) => Number(stdout.match(pattern)[1]);
  const alone = find(/Complete from Ladakh alone \| (\d+)/), together = find(/Complete from Ladakh with partners \| (\d+)/);
  const shared = find(/and (\d+) of the \d+ that partners add for Ladakh/), demo = find(/telescope limits: (\d+) more complete/);
  assert.match(html, new RegExp(`Alone, ${alone}\\.</span> <span>Together, ${together}\\.`));
  assert.ok(html.includes(`I counted ${find(/: (\d+) planets/)} planets`));
  assert.ok(html.includes(`Of the ${together}, ${alone + shared} also have`));
  const bars = [...html.matchAll(/--alone: (\d+); --added: (\d+)"><b>(\d+)</g)].map((m) => m.slice(1).map(Number));
  assert.deepEqual(bars, [[alone, 0, alone], [alone, demo, alone + demo], [alone, together - alone, together]]);
});
