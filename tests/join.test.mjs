// The live counts, and the Dome Kit as it runs in the browser.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { promisify } from "node:util";
import { makeDome } from "../kit/make-dome.mjs";
import { COUNT_DAYS, COUNT_START, FIVE_PLACES, countFrom, countJoining, countWindow } from "../src/planner/count.js";
import { domeFiles } from "../src/planner/dome-kit.js";
import { configProblems, networkNameFor } from "../src/planner/dome-settings.js";
import { EXAMPLE_HOME } from "../src/planner/store.js";
import { zipParts } from "../src/planner/zip.js";
import { ROOT, builtSites, readJson } from "./helpers/build.mjs";
import { DOMES } from "./helpers/sites.mjs";
import { unzip } from "./helpers/unzip.mjs";

const { prod } = await builtSites();
const { planets } = await readJson(ROOT, "src/data/planets.json");
const domes = await Promise.all(DOMES.map(async (id) => ({ id, ...await readJson(ROOT, `kit/domes/${id}.json`) })));
const window = countWindow(COUNT_START);
const listed = await readJson(prod, "still_dark/data/partners.json");
const temp = await mkdtemp(path.join(os.tmpdir(), "still-dark-join-"));
after(async () => { await rm(temp, { recursive: true, force: true }); });

const PLAIN = { network: "hanle_dome", label: "Hanle Dome", demo: false, area: "Ladakh, India", latDeg: 32.78, lonDeg: 78.96, minAltDeg: 25, maxSunAltDeg: -15, apertureCm: 50, faintestVmag: 14, minDepthPct: 0.3 };
const AWKWARD = { ...PLAIN, network: "o_brien", label: "O'Brien & Søn (हनले) Nº5", area: "Kraków / São Paulo, 東京", demo: true, closedNights: ["2027-01-20", "2027-02-01"], holdCallers: ["https://still-dark.pages.dev"], latDeg: -0.5, lonDeg: -179.9 };
const fromBuild = (file) => readFile(path.join(prod, "still_dark", file));

test("the live count gives the study's numbers for Ladakh", async () => {
  const { stdout } = await promisify(execFile)(process.execPath, ["scripts/study.mjs"], { cwd: ROOT });
  const find = (pattern) => Number(stdout.match(pattern)[1]);
  const alone = find(/Complete from Ladakh alone \| (\d+)/);
  // With the partner list the page itself loads.
  assert.deepEqual(await countFrom(EXAMPLE_HOME, { planets, domes: listed, window }), {
    planets: find(/: (\d+) planets/), alone, withDomes: alone + find(/telescope limits: (\d+) more complete/),
    together: find(/Complete from Ladakh with partners \| (\d+)/), sharing: alone + find(/and (\d+) of the \d+ that partners add for Ladakh/),
  });
});

test("a count stays in order, works at the poles and can be stopped", async () => {
  for (const [latDeg, lonDeg] of [[90, 0], [-90, 0], [0, 180], [0, -180], [51.5, -0.13]]) {
    const c = await countFrom({ latDeg, lonDeg, minAltDeg: 30, maxSunAltDeg: -12 }, { planets, domes, window });
    assert.ok(c.alone <= c.withDomes && c.alone <= c.sharing && c.sharing <= c.together, JSON.stringify(c));
  }
  const stop = new AbortController();
  let pauses = 0;
  assert.equal(await countFrom(EXAMPLE_HOME, { planets, domes, window, signal: stop.signal, pause: () => { if ((pauses += 1) === 3) stop.abort(); } }), null);
  assert.equal(pauses, 3);
});

test("the two weeks are the published ones until they are over", () => {
  const day = 86400000;
  assert.equal(countWindow(Date.UTC(2027, 0, 2)).startMs, COUNT_START);
  assert.equal(countWindow(COUNT_START + COUNT_DAYS * day - 1).startMs, COUNT_START);
  assert.deepEqual(countWindow(Date.UTC(2027, 1, 3, 15)), { startMs: Date.UTC(2027, 1, 3), endMs: Date.UTC(2027, 1, 17) });
});

test("one more dome never lowers the count, and a telescope that can see nothing adds nothing", async () => {
  const arizona = { ...FIVE_PLACES[3], faintestVmag: 13.5, minDepthPct: 0.4 };
  const good = await countJoining(arizona, { planets, domes, window });
  assert.ok(good.after > good.before && good.before > 0, JSON.stringify(good));
  const blind = await countJoining({ ...arizona, faintestVmag: 1 }, { planets, domes, window });
  assert.deepEqual(blind, { before: good.before, after: good.before });
});

test("the browser makes the same site as the command-line kit, byte for byte", async () => {
  for (const config of [PLAIN, AWKWARD, domes.map(({ id, ...d }) => d)[0]]) {
    assert.deepEqual(configProblems(config), []);
    const outDir = path.join(temp, config.network);
    await makeDome({ config, outDir });
    const entries = (await readdir(outDir, { recursive: true, withFileTypes: true })).filter((e) => e.isFile()).map((e) => path.relative(outDir, path.join(e.parentPath, e.name)).split(path.sep).join("/"));
    const files = await domeFiles(config, fromBuild);
    assert.deepEqual(files.map((f) => f.path), entries.sort());
    for (const { path: file, bytes } of files) assert.ok(Buffer.from(bytes).equals(await readFile(path.join(outDir, file))), `${config.network}: ${file} differs`);
  }
});

test("the browser kit refuses bad settings", async () => {
  await assert.rejects(domeFiles({ ...PLAIN, label: "<b>Hi</b>", latDeg: 99 }, fromBuild), /label: must be.*\nlatDeg: must be/s);
});

test("a network name can be made from any observatory's name", () => {
  for (const [label, name] of [["Hanle Dome", "hanle_dome"], ["Kraków Øst 2", "krakow_st_2"], ["51 North Dome", "north_dome"], ["हनले", "my_observatory"], ["A", "my_observatory"], ["x".repeat(39) + " yy", "x".repeat(39)]]) {
    assert.equal(networkNameFor(label), name);
    assert.deepEqual(configProblems({ ...PLAIN, network: networkNameFor(label) }), []);
  }
});

test("the ZIP file opens in other programs with the same contents", async () => {
  const files = await domeFiles(AWKWARD, fromBuild);
  const found = unzip(Buffer.concat(zipParts(files, new Date(2027, 0, 2, 12, 30, 10))));
  assert.deepEqual(found.map((f) => f.path), files.map((f) => f.path));
  found.forEach(({ path: file, bytes }, i) => assert.ok(bytes.equals(Buffer.from(files[i].bytes)), file));
  // "123456789" has a well-known checksum.
  assert.equal(Buffer.from(zipParts([{ path: "a", bytes: new TextEncoder().encode("123456789") }])[0]).readUInt32LE(14), 0xcbf43926);
});
