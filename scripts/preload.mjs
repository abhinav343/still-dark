// Lists a page's scripts in its HTML, so the browser loads them together. The files import each
// other several levels deep, and would otherwise be found one round trip at a time.
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const IMPORT = /^\s*(?:import|export)\b[^"'()]*?["'](\.[^"']+)["']/gm;

/** The files that `entries` import, at any depth, and the entries themselves. Paths are relative to `folder`. */
export async function importsOf(folder, entries) {
  const found = new Set(entries);
  for (const file of found) {
    const text = await readFile(path.join(folder, file), "utf8");
    for (const [, target] of text.matchAll(IMPORT)) found.add(path.posix.join(path.posix.dirname(file), target));
  }
  return [...found];
}

/**
 * Add a modulepreload link to index.html for everything its own scripts need, and for the
 * runtime and site actions, which the assistant loads later.
 */
export async function preloadScripts(folder) {
  const file = path.join(folder, "index.html");
  const html = await readFile(file, "utf8");
  const own = [...html.matchAll(/<script type="module" src="([^"]+)"/g)].map((m) => m[1]);
  const files = await importsOf(folder, [...own, "runtime/index.js", "site-actions.js"]);
  const links = files.map((f) => `  <link rel="modulepreload" href="${f}">\n`).join("");
  await writeFile(file, html.replace(/^[ \t]*<script type="module"/m, (first) => `${links}${first}`));
}
