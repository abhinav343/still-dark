// Assemble the four sites into dist/<network>/.
// Usage: node scripts/build.mjs [--env local|prod]
import { execFile } from "node:child_process";
import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { checkAgentNames, domeTemplate, makeDome } from "../kit/make-dome.mjs";
import { HOLOVESSEL } from "../src/planner/second-look.js";
import { headersFor } from "./headers.mjs";
import { preloadScripts } from "./preload.mjs";

const run = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SKILL = path.join(ROOT, "vendor/agentic-web/skills/agentify-website");
const PLANNER = "still_dark";
const env = process.argv.includes("prod") ? "prod" : "local";

const readJson = async (file) => JSON.parse(await readFile(path.join(ROOT, file), "utf8"));

/** Replace @@origin.<network>@@ in every text file of our own under a folder. */
async function fillTokens(folder, values) {
  for (const entry of await readdir(folder, { withFileTypes: true, recursive: true })) {
    const file = path.join(entry.parentPath, entry.name);
    if (!entry.isFile() || path.relative(folder, file).startsWith(`runtime${path.sep}`) || !/\.(html|js|json|css|hocon)$/.test(entry.name)) continue;
    const text = await readFile(file, "utf8");
    const filled = text.replace(/@@([a-z_.]+)@@/g, (token, key) => {
      if (!(key in values)) throw new Error(`Unknown token ${token} in ${path.relative(ROOT, file)}`);
      return values[key];
    });
    if (filled !== text) await writeFile(file, filled);
  }
}

async function buildPlanner(origins, domes) {
  const out = path.join(ROOT, "dist", PLANNER);
  await cp(path.join(ROOT, "src/ui"), out, { recursive: true });
  await cp(path.join(ROOT, "src/network"), out, { recursive: true });
  for (const name of ["sky", "planner", "data", "weather.js", "site-actions.js"]) {
    await cp(path.join(ROOT, "src", name), path.join(out, name), { recursive: true });
  }
  // The free chat's model. Only /llm/ runs it; every other address stays a plain file.
  await cp(path.join(ROOT, "src/llm/worker.js"), path.join(out, "_worker.js"));
  await writeFile(path.join(out, "_routes.json"), `${JSON.stringify({ version: 1, include: ["/llm/*"], exclude: [] }, null, 2)}\n`);
  for (const name of ["LICENSE", "NOTICE"]) await cp(path.join(ROOT, name), path.join(out, `${name}.txt`));
  await cp(path.join(SKILL, "runtime"), path.join(out, "runtime"), { recursive: true });
  // The public facts about each partner that the planner checks answers against.
  const partners = domes.map((dome) => ({
    id: dome.network, label: dome.label, demo: dome.demo, area: dome.area,
    origin: origins[dome.network], url: `${origins[dome.network]}/${dome.network}`,
    latDeg: dome.latDeg, lonDeg: dome.lonDeg, minAltDeg: dome.minAltDeg, maxSunAltDeg: dome.maxSunAltDeg,
    faintestVmag: dome.faintestVmag, minDepthPct: dome.minDepthPct,
  }));
  await writeFile(path.join(out, "data/partners.json"), `${JSON.stringify(partners, null, 2)}\n`);
  await fillTokens(out, Object.fromEntries(Object.entries(origins).map(([k, v]) => [`origin.${k}`, v])));
  await preloadScripts(out);
  await writeFile(path.join(out, "_headers"), headersFor({ network: PLANNER, partners: partners.map((p) => p.origin), services: [HOLOVESSEL.origin] }));
  const { stdout, stderr } = await run(process.execPath, [path.join(SKILL, "scripts/build_network.mjs"), path.join(out, `${PLANNER}.hocon`), "--manifest", path.join(out, "agent-manifest.json")]);
  await checkAgentNames(out, PLANNER);
  await mkdir(path.join(out, "kit"));
  await writeFile(path.join(out, "kit/template.json"), JSON.stringify(await domeTemplate(out)));
  return { network: PLANNER, log: stdout + stderr };
}

const origins = (await readJson("config/origins.json"))[env];
const domes = await Promise.all(Object.keys(origins).filter((n) => n !== PLANNER).map((n) => readJson(`kit/domes/${n}.json`)));
await rm(path.join(ROOT, "dist"), { recursive: true, force: true });
await mkdir(path.join(ROOT, "dist"), { recursive: true });
const built = await Promise.all([
  buildPlanner(origins, domes),
  ...domes.map((config) => makeDome({ config: { ...config, holdCallers: [origins[PLANNER]] }, outDir: path.join(ROOT, "dist", config.network) })),
]);
for (const { network, log } of built) {
  const notes = String(log || "").split(/\r?\n/).filter((l) => /WARNING|ERROR/.test(l));
  console.log([`${network}: built for ${env}`, ...notes.map((l) => `  ${l}`)].join("\n"));
}
