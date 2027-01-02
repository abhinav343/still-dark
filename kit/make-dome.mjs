// The Dome Kit: turns one settings file into a complete agent site for an observatory.
// Usage: node kit/make-dome.mjs my-observatory.json --out my-site
import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { headersFor } from "../scripts/headers.mjs";
import { preloadScripts } from "../scripts/preload.mjs";
import { NAME_STANDIN, configProblems, fillText, fullSettings, settingsText, tokensOf } from "../src/planner/dome-settings.js";

export { configProblems };

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SKILL = path.join(ROOT, "vendor/agentic-web/skills/agentify-website");
const TEXT_FILE = /\.(html|js|json|css|hocon|svg|txt)$/;

/* ---------- writing the site ---------- */

async function fillTokens(folder, values, strict) {
  for (const entry of await readdir(folder, { withFileTypes: true, recursive: true })) {
    const file = path.join(entry.parentPath, entry.name);
    const inside = path.relative(folder, file).split(path.sep);
    if (!entry.isFile() || !TEXT_FILE.test(entry.name) || inside[0] === "runtime") continue;
    const text = await readFile(file, "utf8");
    const filled = fillText(inside.join("/"), text, values, strict);
    if (filled !== text) await writeFile(file, filled);
  }
}

function buildNetwork(outDir, network) {
  const script = path.join(SKILL, "scripts/build_network.mjs");
  const args = [script, path.join(outDir, `${network}.hocon`), "--manifest", path.join(outDir, "agent-manifest.json")];
  return new Promise((resolve, reject) => {
    execFile(process.execPath, args, (error, stdout, stderr) => {
      if (error) reject(new Error(`The agent network did not build:\n${stdout}${stderr}`)); else resolve(stdout + stderr);
    });
  });
}

/** The specification wants every agent in a network to have its own name. */
export async function checkAgentNames(outDir, network) {
  const { tools } = JSON.parse(await readFile(path.join(outDir, `${network}.network.json`), "utf8"));
  const names = tools.map((t) => t.name);
  const twice = names.find((name, i) => names.indexOf(name) !== i);
  if (twice) throw new Error(`Two agents in ${network} are called ${twice}. Give each its own name.`);
}

/** Write every file of a site but dome.json. `values` are the tokens to fill in. */
async function writeSite(out, network, values, strict) {
  await mkdir(out, { recursive: true });
  const copy = (from, to = "") => cp(path.join(ROOT, from), path.join(out, to), { recursive: true });
  await copy("kit/template/ui");
  await copy("kit/template/network");
  await Promise.all([copy("src/sky", "sky"), copy("src/weather.js", "weather.js"), copy("LICENSE", "LICENSE.txt"), copy("NOTICE", "NOTICE.txt"), cp(path.join(SKILL, "runtime"), path.join(out, "runtime"), { recursive: true })]);
  await rename(path.join(out, "dome.hocon"), path.join(out, `${network}.hocon`));
  await fillTokens(out, values, strict);
  await preloadScripts(out);
  await writeFile(path.join(out, "_headers"), headersFor({ network, sharesActions: true }));
  const log = await buildNetwork(out, network);
  await checkAgentNames(out, network);
  return log;
}

/**
 * Write a dome's site to `outDir`. Files already there with the same names are replaced;
 * others are left alone. Throws an Error that lists every problem with the settings.
 */
export async function makeDome({ config, outDir }) {
  const problems = configProblems(config);
  if (problems.length) throw new Error(`The settings have ${problems.length} problem${problems.length === 1 ? "" : "s"}:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
  const dome = fullSettings(config);
  const out = path.resolve(outDir);
  const log = await writeSite(out, dome.network, tokensOf(dome), true);
  await writeFile(path.join(out, "dome.json"), settingsText(dome));
  return { network: dome.network, outDir: out, log };
}

/**
 * The template for the kit's form on the planner's page: a whole site with a stand-in for its
 * name and the other tokens still open. `plannerDir` is the built planner. Files that are the
 * same there are only named, and the browser reads them from the planner.
 */
export async function domeTemplate(plannerDir) {
  const out = await mkdtemp(path.join(os.tmpdir(), "still-dark-template-"));
  try {
    await writeSite(out, NAME_STANDIN, { network: NAME_STANDIN, desk: `${NAME_STANDIN}_desk` }, false);
    const texts = {};
    const shared = [];
    for (const entry of await readdir(out, { withFileTypes: true, recursive: true })) {
      if (!entry.isFile()) continue;
      const file = path.relative(out, path.join(entry.parentPath, entry.name)).split(path.sep).join("/");
      const bytes = await readFile(path.join(out, file));
      const same = await readFile(path.join(plannerDir, file)).then((b) => b.equals(bytes), () => false);
      // Hosts may change a page's address or its text, so pages always travel in the template.
      if (same && !file.endsWith(".html")) shared.push(file); else texts[file] = bytes.toString("utf8");
    }
    return { texts, shared: shared.sort() };
  } finally { await rm(out, { recursive: true, force: true }); }
}

/* ---------- command line ---------- */

async function main(args) {
  const at = args.indexOf("--out");
  const target = at < 0 ? null : args[at + 1];
  const [file, ...extra] = at < 0 ? args : [...args.slice(0, at), ...args.slice(at + 2)];
  if (!file || !target || extra.length) throw new Error("Usage: node kit/make-dome.mjs my-observatory.json --out my-site");
  let config;
  try { config = JSON.parse(await readFile(file, "utf8")); } catch (error) { throw new Error(`Could not read ${file}: ${error.message}`); }
  const { network, outDir, log } = await makeDome({ config, outDir: target });
  for (const line of log.split(/\r?\n/)) if (line.startsWith("WARNING")) console.log(line);
  console.log(`Wrote ${network} to ${outDir}. Upload that folder to any static host that reads a _headers file.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => { console.error(error.message); process.exitCode = 1; });
}
