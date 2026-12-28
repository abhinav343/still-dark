// The Dome Kit: turns one settings file into a complete agent site for an observatory.
// Usage: node kit/make-dome.mjs my-observatory.json --out my-site
import { execFile } from "node:child_process";
import { cp, mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { headersFor } from "../scripts/headers.mjs";
import { preloadScripts } from "../scripts/preload.mjs";
import { parseDate } from "../src/sky/index.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SKILL = path.join(ROOT, "vendor/agentic-web/skills/agentify-website");
const TEXT_FILE = /\.(html|js|json|css|hocon|svg|txt)$/;

/* ---------- checking the settings ---------- */

const number = (low, high) => (v) => (typeof v === "number" && v >= low && v <= high ? null : `must be a number from ${low} to ${high}`);
// These go into a page and into an agent's instructions, so only plain writing is allowed.
const words = (max) => (v) => (typeof v === "string" && v === v.trim() && v.length >= 1 && v.length <= max && /^[\p{L}\p{M}\p{N} .,'’&()\/-]+$/u.test(v)
  ? null : `must be 1 to ${max} characters: letters, digits, spaces and . , ' & ( ) / -`);

function listOf(max, check) {
  return (v) => {
    if (!Array.isArray(v) || v.length > max) return `must be a list of up to ${max} entries`;
    if (new Set(v).size !== v.length) return "has the same entry twice";
    const bad = v.map(check).findIndex(Boolean);
    return bad < 0 ? null : `entry ${bad + 1} ${check(v[bad])}`;
  };
}

function originProblem(value) {
  let url = null;
  try { url = new URL(value); } catch { /* handled below */ }
  const local = url && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (typeof value === "string" && url?.origin === value && (url.protocol === "https:" || (local && url.protocol === "http:"))) return null;
  return "must be a site's exact origin, such as https://example.org, with no path and no * (http only for localhost)";
}

// Every field, with its check. `optional` gives the value used when it is left out.
const FIELDS = {
  network: { check: (v) => (typeof v === "string" && /^[a-z][a-z0-9]*(_[a-z0-9]+)*$/.test(v) && v.length >= 3 && v.length <= 40 ? null : "must be 3 to 40 lower-case letters, digits and single underscores, starting with a letter") },
  label: { check: words(60) },
  demo: { check: (v) => (typeof v === "boolean" ? null : "must be true or false: true if the telescope is not real") },
  area: { check: words(80) },
  latDeg: { check: number(-90, 90) },
  lonDeg: { check: number(-180, 180) },
  minAltDeg: { check: number(0, 80) },
  maxSunAltDeg: { check: number(-18, -6) },
  apertureCm: { check: number(1, 1100) },
  faintestVmag: { check: number(1, 25) },
  minDepthPct: { check: number(0.001, 50) },
  closedNights: { optional: [], check: listOf(366, (v) => (Number.isNaN(parseDate(v)) ? "must be a real date such as 2027-01-20" : null)) },
  holdCallers: { optional: [], check: listOf(50, originProblem) },
};

/** List every problem with a settings object. An empty list means it can be used. */
export function configProblems(config) {
  if (config === null || typeof config !== "object" || Array.isArray(config)) return ["The settings must be one JSON object."];
  const problems = [];
  for (const key of Object.keys(config)) if (!Object.hasOwn(FIELDS, key)) problems.push(`${key}: is not a setting. The settings are ${Object.keys(FIELDS).join(", ")}.`);
  for (const [key, { check, optional }] of Object.entries(FIELDS)) {
    if (!Object.hasOwn(config, key)) {
      if (optional === undefined) problems.push(`${key}: is missing`);
      continue;
    }
    const problem = check(config[key]);
    if (problem) problems.push(`${key}: ${problem}`);
  }
  return problems;
}

/* ---------- writing the site ---------- */

const escapeHtml = (text) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
// In code and data files a token always stands inside double quotes or a comment.
const escapeQuoted = (text) => JSON.stringify(text).slice(1, -1);

/** The values behind @@dome.<field>@@: every setting, and two worked out from them. */
function tokensOf(dome) {
  const values = Object.fromEntries(Object.entries(dome).map(([key, value]) => [key, Array.isArray(value) ? value.join(", ") : String(value)]));
  return {
    ...values,
    desk: `${dome.network}_desk`,
    demoNote: dome.demo ? " This is a demonstration: the place, the sky and the weather are real, but the telescope and its bookings are not. Say so whenever you offer or hold time." : "",
  };
}

async function fillTokens(folder, dome) {
  const values = tokensOf(dome);
  for (const entry of await readdir(folder, { withFileTypes: true, recursive: true })) {
    const file = path.join(entry.parentPath, entry.name);
    const inside = path.relative(folder, file).split(path.sep);
    if (!entry.isFile() || !TEXT_FILE.test(entry.name) || inside[0] === "runtime") continue;
    const escape = /\.(html|svg)$/.test(entry.name) ? escapeHtml : escapeQuoted;
    const text = await readFile(file, "utf8");
    const filled = text.replace(/@@dome\.([A-Za-z]+)@@/g, (token, key) => {
      if (!Object.hasOwn(values, key)) throw new Error(`Unknown token ${token} in ${inside.join("/")}`);
      return escape(values[key]);
    });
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

/**
 * Write a dome's site to `outDir`. Files already there with the same names are replaced;
 * others are left alone. Throws an Error that lists every problem with the settings.
 */
export async function makeDome({ config, outDir }) {
  const problems = configProblems(config);
  if (problems.length) throw new Error(`The settings have ${problems.length} problem${problems.length === 1 ? "" : "s"}:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
  const dome = Object.fromEntries(Object.entries(FIELDS).map(([key, { optional }]) => [key, config[key] ?? optional]));
  const out = path.resolve(outDir);
  await mkdir(out, { recursive: true });
  const copy = (from, to = "") => cp(path.join(ROOT, from), path.join(out, to), { recursive: true });
  await copy("kit/template/ui");
  await copy("kit/template/network");
  await Promise.all([copy("src/sky", "sky"), copy("src/weather.js", "weather.js"), copy("LICENSE", "LICENSE.txt"), copy("NOTICE", "NOTICE.txt"), cp(path.join(SKILL, "runtime"), path.join(out, "runtime"), { recursive: true })]);
  await rename(path.join(out, "dome.hocon"), path.join(out, `${dome.network}.hocon`));
  await fillTokens(out, dome);
  await writeFile(path.join(out, "dome.json"), `${JSON.stringify(dome, null, 2)}\n`);
  await preloadScripts(out);
  await writeFile(path.join(out, "_headers"), headersFor({ network: dome.network, sharesActions: true }));
  const log = await buildNetwork(out, dome.network);
  await checkAgentNames(out, dome.network);
  return { network: dome.network, outDir: out, log };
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
