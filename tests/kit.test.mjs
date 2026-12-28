// The Dome Kit: the generator and the dome's own check_window. No live network.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { checkAgentNames, makeDome } from "../kit/make-dome.mjs";
import { applyHeaders } from "../scripts/headers.mjs";
import { ROOT, readJson } from "./helpers/build.mjs";
import { DOMES } from "./helpers/sites.mjs";

const run = promisify(execFile);
// The example in ARCHITECTURE.md section 9.
const CONFIG = {
  network: "tenerife_dome", label: "Tenerife Dome", demo: true, area: "Tenerife, Spain", latDeg: 28.3, lonDeg: -16.5,
  minAltDeg: 30, maxSunAltDeg: -12, apertureCm: 40, faintestVmag: 13.5, minDepthPct: 0.4,
  closedNights: ["2027-01-20"], holdCallers: ["https://still-dark.pages.dev"],
};

const temp = await mkdtemp(path.join(os.tmpdir(), "still-dark-kit-"));
await writeFile(path.join(temp, "package.json"), '{ "type": "module" }\n');
after(async () => { await rm(temp, { recursive: true, force: true }); });

async function textFiles(folder) {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  return entries.filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name))
    .filter((f) => !path.relative(folder, f).startsWith(`runtime${path.sep}`) && /(\.(html|js|json|hocon|css|svg)|_headers)$/.test(f));
}

test("a valid settings file makes a whole site", async () => {
  const outDir = path.join(temp, "good");
  const result = await makeDome({ config: CONFIG, outDir });
  assert.equal(result.network, "tenerife_dome");
  assert.equal(path.resolve(result.outDir), path.resolve(outDir));
  for (const file of ["index.html", "styles.css", "dome-page.js", "hold-view.js", "site.js", "site-actions.js", "dome-logic.js",
    "weather.js", "sky/index.js", "dome.json", "_headers", "agent-manifest.json", "links.json", "tenerife_dome.hocon",
    "tenerife_dome.network.json", "bridge/bridge-actions.js", "bridge/action-bridge.html", "runtime/engine.js"]) {
    await stat(path.join(outDir, file));
  }
  assert.deepEqual(await readJson(outDir, "dome.json"), CONFIG);
  for (const file of await textFiles(outDir)) assert.doesNotMatch(await readFile(file, "utf8"), /@@[A-Za-z_.]+@@/, file);
  assert.match(await readFile(path.join(outDir, "index.html"), "utf8"), /Tenerife Dome/);
});

test("the bridge's headers name every file it loads, and no others", async () => {
  const outDir = path.join(temp, "good");
  const needed = new Set();
  const follow = async (file) => {
    if (needed.has(file)) return;
    needed.add(file);
    const code = await readFile(path.join(outDir, file), "utf8");
    for (const [, from] of code.matchAll(/^\s*(?:import|export)\s[^;]*?from\s*["'](\.[^"']+)["']/gm)) await follow(path.posix.join(path.posix.dirname(file), from));
  };
  await follow("runtime/action-bridge.js");
  await follow("bridge/bridge-actions.js");
  const headers = await readFile(path.join(outDir, "_headers"), "utf8");
  for (const page of ["/bridge/action-bridge", "/bridge/action-bridge.html"]) {
    const named = [...applyHeaders(headers, page).link.matchAll(/<\/([^>]+)>; rel=modulepreload/g)].map((m) => m[1]);
    assert.deepEqual(named.sort(), [...needed].sort(), page);
  }
  // Cloudflare Pages ignores a longer line.
  for (const line of headers.split("\n")) assert.ok(line.length <= 2000, line.slice(0, 60));
});

test("the three demo observatories are valid and say they are demos", async () => {
  for (const name of DOMES) {
    const config = await readJson(ROOT, `kit/domes/${name}.json`);
    assert.equal(config.network, name);
    assert.equal(config.demo, true);
    await makeDome({ config, outDir: path.join(temp, `demo-${name}`) });
  }
});

test("a bad settings file lists every problem and writes nothing", async () => {
  const outDir = path.join(temp, "bad");
  const config = { ...CONFIG, latDeg: 200, lonDeg: "west", apertureCm: -1, closedNights: ["2027-02-30"], holdCallers: ["*"] };
  delete config.label;
  await assert.rejects(makeDome({ config, outDir }), (error) => {
    for (const field of ["label", "latDeg", "lonDeg", "apertureCm", "closedNights", "holdCallers"]) assert.ok(error.message.includes(field), `${field} missing from: ${error.message}`);
    return true;
  });
  await assert.rejects(stat(outDir), { code: "ENOENT" });
});

test("unknown fields are refused", async () => {
  await assert.rejects(makeDome({ config: { ...CONFIG, telephone: "123", __extra: 1 }, outDir: path.join(temp, "extra") }),
    (error) => error.message.includes("telephone") && error.message.includes("__extra"));
});

test("a hostile label never reaches a page as markup", async () => {
  for (const [i, label] of ['<img src=x onerror=alert(1)>', '"><script>alert(1)</script>', 'Dome ${x} @@origin.x@@'].entries()) {
    const outDir = path.join(temp, `hostile-${i}`);
    try {
      await makeDome({ config: { ...CONFIG, label }, outDir });
    } catch (error) {
      assert.match(error.message, /label/, `refused for another reason: ${error.message}`);
      continue; // refusing it is safe too
    }
    for (const file of await textFiles(outDir)) {
      if (file.endsWith(".html")) assert.ok(!(await readFile(file, "utf8")).includes(label), `${label} is raw in ${file}`);
    }
  }
});

test("the page names every script it and the assistant load, once, and each one exists", async () => {
  const outDir = path.join(temp, "preload");
  await makeDome({ config: CONFIG, outDir });
  const html = await readFile(path.join(outDir, "index.html"), "utf8");
  const listed = [...html.matchAll(/<link rel="modulepreload" href="([^"]+)">/g)].map((m) => m[1]);
  assert.equal(new Set(listed).size, listed.length, "a script is listed twice");
  for (const file of listed) assert.ok((await readFile(path.join(outDir, file), "utf8")).length, file);
  for (const file of ["dome-page.js", "site.js", "sky/bodies.js", "runtime/index.js", "runtime/llm.js", "runtime/provider-http-error.js", "site-actions.js", "action-specs.js"]) {
    assert.ok(listed.includes(file), `${file} is not listed`);
  }
  assert.ok(html.indexOf("modulepreload") < html.indexOf('<script type="module"'));
});

test("an allowed label with & and ' is escaped in HTML and keeps the code valid", async () => {
  const outDir = path.join(temp, "quotes");
  const label = "O'Neill & Sons Dome";
  await makeDome({ config: { ...CONFIG, label }, outDir });
  const html = await readFile(path.join(outDir, "index.html"), "utf8");
  assert.ok(!html.includes(label), "label is not escaped in index.html");
  assert.match(html, /O&#(39|x27);Neill &(amp|#38|#x26);/);
  assert.equal((await readJson(outDir, "agent-manifest.json")).brand, label);
  for (const file of await textFiles(outDir)) if (file.endsWith(".js")) await run(process.execPath, ["--check", file]);
});

// ---- check_window, on a built dome ----

const realFetch = globalThis.fetch;
const realNow = Date.now;
let logic;
let requests = [];
let weatherUp = true;
// The forecast limit counts from today, so pin today.
const TODAY = Date.parse("2027-01-12T00:00Z");

before(async () => {
  await makeDome({ config: CONFIG, outDir: path.join(temp, "logic") });
  logic = await import(pathToFileURL(path.join(temp, "logic", "dome-logic.js")).href);
  Date.now = () => TODAY;
  globalThis.fetch = async (url) => {
    requests.push(String(url));
    if (!weatherUp) throw new Error("offline");
    const day = Date.parse(`${new URL(url).searchParams.get("start_date")}T00:00Z`) / 1000;
    const time = Array.from({ length: 48 }, (_, i) => day + i * 3600);
    return new Response(JSON.stringify({ hourly: { time, cloud_cover: time.map(() => 40) } }), { headers: { "Content-Type": "application/json" } });
  };
});
after(() => { globalThis.fetch = realFetch; Date.now = realNow; });

// From Tenerife on 14 January, RA 84 Dec 0 (Orion) is high at 22:00-23:00 UTC in a dark sky.
const GOOD = { raDeg: 84, decDeg: 0, vmag: 11, depthPct: 1.5, start: "2027-01-14T22:00Z", end: "2027-01-14T23:00Z" };
const check = async (change = {}, dome = CONFIG) => logic.checkWindow(dome, { ...GOOD, ...change });

async function no(change, reason) {
  const answer = await check(change);
  assert.equal(answer.canHelp, false, JSON.stringify(answer));
  assert.deepEqual(answer.segments, []);
  assert.match(answer.reasons.join(" | "), reason);
  return answer;
}

test("check_window says yes to a good request, with cloud", async () => {
  requests = [];
  const answer = await check();
  assert.equal(answer.canHelp, true, JSON.stringify(answer));
  assert.deepEqual(answer.segments, [{ start: GOOD.start, end: GOOD.end }]);
  assert.equal(answer.cloudPct, 40);
  assert.ok(answer.weatherSource);
  assert.ok(requests.length === 1 && requests[0].startsWith("https://api.open-meteo.com/"));
});

test("check_window says no in daylight, too low, too faint and too shallow", async () => {
  await no({ start: "2027-01-14T12:00Z", end: "2027-01-14T14:00Z" }, /daylight|twilight/i);
  // Dec -70 never rises at latitude 28.3 (highest altitude 90 - 98.3 < 0).
  await no({ decDeg: -70 }, /below|low/i);
  await no({ vmag: 14 }, /faint/i);
  await no({ depthPct: 0.1 }, /shallow/i);
});

test("check_window says no on a closed night", async () => {
  await no({ start: "2027-01-20T22:00Z", end: "2027-01-20T23:00Z" }, /closed/i);
});

test("check_window says cloud unknown beyond the forecast and when the weather service is down", async () => {
  requests = [];
  const later = await check({ start: "2027-02-14T21:00Z", end: "2027-02-14T22:00Z" });
  assert.equal(later.canHelp, true, JSON.stringify(later));
  assert.equal(later.cloudPct, null);
  assert.deepEqual(requests, []);
  weatherUp = false;
  const down = await check();
  weatherUp = true;
  assert.equal(down.canHelp, true);
  assert.equal(down.cloudPct, null);
});

test("time that is over is not offered or held, and a running window starts now", async () => {
  await no({ start: "2027-01-11T22:00Z", end: "2027-01-11T23:00Z" }, /already past/i);
  assert.equal(logic.checkHold(CONFIG, { ...GOOD, start: "2020-01-14T22:00Z", end: "2020-01-14T23:00Z" }).ok, false);
  const running = await check({ start: "2027-01-11T23:00Z", end: "2027-01-12T01:00Z" });
  assert.deepEqual(running.segments, [{ start: "2027-01-12T00:00Z", end: "2027-01-12T01:00Z" }]);
  assert.match(running.reasons.join(), /already past/i);
});

test("a hold respects the telescope's limits, and a window may last 26 hours", async () => {
  assert.equal(logic.checkHold(CONFIG, GOOD).ok, true);
  assert.match(logic.checkHold(CONFIG, { ...GOOD, vmag: 14 }).reason, /too faint/i);
  assert.equal((await check({ end: "2027-01-15T23:00Z" })).canHelp, true);
  await no({ end: "2027-01-16T01:00Z" }, /26 hours/);
});

test("two agents with one name are refused", async () => {
  const folder = path.join(temp, "twins");
  await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, "x.network.json"), JSON.stringify({ tools: [{ name: "a" }, { name: "b" }, { name: "b" }] }));
  await assert.rejects(checkAgentNames(folder, "x"), /called b/);
});

// Last: holds stay for the rest of this process.
test("check_window says no to time already held for another star, and the hold keeps the name private", async () => {
  const held = logic.holds.add({ raDeg: 90, decDeg: 5, start: GOOD.start, end: GOOD.end, contact: "Private Person" });
  assert.deepEqual(Object.keys(held).sort(), ["end", "reference", "start"]);
  assert.match(held.reference, /^TD-[0-9A-Z]{5}$/);
  const answer = await no({}, /book|held/i);
  assert.ok(!JSON.stringify(answer).includes("Private Person"));
});
