// src/sky against astropy (fixtures/sky.json, written by scripts/make-fixtures.py).
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixtures = JSON.parse(await readFile(path.join(here, "fixtures/sky.json"), "utf8"));

// The contract names the functions, not the files, so gather the exports of src/sky/.
const sky = {};
for (const name of (await readdir(path.join(here, "../src/sky"))).filter((n) => /\.m?js$/.test(n))) {
  Object.assign(sky, await import(pathToFileURL(path.join(here, "../src/sky", name)).href));
}

// Tolerances: ARCHITECTURE.md section 6.
const ALT_TOL = 0.1;
const TIME_TOL_MS = 10_000;
const SEP_TOL = 1;
// The contract gives none for the lit fraction; 0.02 is this test's own choice.
const LIT_TOL = 0.02;

/** Fail with the worst case's input if any case is further off than the tolerance. */
function within(cases, error, tolerance, unit) {
  let worst = { off: 0 };
  let count = 0;
  for (const input of cases) {
    const off = error(input);
    if (!(off <= tolerance)) count += 1;
    if (!(off <= worst.off)) worst = { off, input };
  }
  assert.equal(count, 0, `${count} of ${cases.length} off by more than ${tolerance} ${unit}; worst ${worst.off} for ${JSON.stringify(worst.input)}`);
}

test("sunAltitude matches astropy within 0.1 degree", () => {
  assert.equal(fixtures.sun.length, 40);
  within(fixtures.sun, (c) => Math.abs(sky.sunAltitude(c.ms, c.latDeg, c.lonDeg) - c.altDeg), ALT_TOL, "deg");
});

test("targetAltitude matches astropy within 0.1 degree", () => {
  within(fixtures.target, (c) => Math.abs(sky.targetAltitude(c.ms, c.raDeg, c.decDeg, c.latDeg, c.lonDeg) - c.altDeg), ALT_TOL, "deg");
});

test("bjdTdbToUtcMs matches astropy within 10 seconds", () => {
  within(fixtures.bjd, (c) => Math.abs(sky.bjdTdbToUtcMs(c.bjdTdb, c.raDeg, c.decDeg) - c.utcMs), TIME_TOL_MS, "ms");
});

test("moon separation within 1 degree and illumination within 0.02", () => {
  within(fixtures.moon, (c) => Math.abs(sky.moon(c.ms, c.raDeg, c.decDeg).separationDeg - c.separationDeg), SEP_TOL, "deg");
  within(fixtures.moon, (c) => Math.abs(sky.moon(c.ms, c.raDeg, c.decDeg).illumination - c.illumination), LIT_TOL, "of the disc");
});

const LADAKH = { latDeg: 32.78, lonDeg: 78.96, minAltDeg: 30, maxSunAltDeg: -12 };
const utc = (text) => Date.parse(text);
const STEP = 60_000;
const EDGE = 1000;

function meets(ms, raDeg, decDeg, site) {
  return sky.targetAltitude(ms, raDeg, decDeg, site.latDeg, site.lonDeg) >= site.minAltDeg - 1e-9
    && sky.sunAltitude(ms, site.latDeg, site.lonDeg) <= site.maxSunAltDeg + 1e-9;
}

/** Segments lie inside the window, every step in them meets the limits, the step outside each end does not. */
function checkSegments(query) {
  const { startMs, endMs, raDeg, decDeg, site } = query;
  const segments = sky.observable(query);
  const say = `for ${JSON.stringify(query)}: ${JSON.stringify(segments)}`;
  let previousEnd = -Infinity;
  for (const segment of segments) {
    assert.ok(segment.startMs >= startMs && segment.endMs <= endMs && segment.endMs >= segment.startMs, `segment outside the window ${say}`);
    assert.ok(segment.startMs > previousEnd, `segments overlap or are out of order ${say}`);
    previousEnd = segment.endMs;
    // An edge is a crossing instant, so the ends are tested 1 s inside it.
    const inner = [segment.startMs + EDGE, segment.endMs - EDGE];
    for (let ms = segment.startMs + STEP; ms < segment.endMs; ms += STEP) inner.push(ms);
    if (segment.endMs - segment.startMs >= 2 * EDGE) for (const ms of inner) {
      assert.ok(meets(ms, raDeg, decDeg, site), `${new Date(ms).toISOString()} breaks a limit ${say}`);
    }
    for (const ms of [segment.startMs - STEP, segment.endMs + STEP]) {
      if (ms >= startMs && ms <= endMs) assert.ok(!meets(ms, raDeg, decDeg, site), `${new Date(ms).toISOString()} just outside still meets the limits ${say}`);
    }
  }
  // Nothing observable is left out: each grid point that meets the limits is in a segment.
  for (let ms = startMs; ms <= endMs; ms += STEP) {
    if (meets(ms, raDeg, decDeg, site)) assert.ok(segments.some((s) => ms >= s.startMs - EDGE && ms <= s.endMs + EDGE), `${new Date(ms).toISOString()} is missing ${say}`);
  }
  return segments;
}

test("observable: a January night in Ladakh, Orion star, a day and a half of grid", () => {
  const segments = checkSegments({ startMs: utc("2027-01-14T06:00Z"), endMs: utc("2027-01-15T18:00Z"), raDeg: 84, decDeg: 0, site: LADAKH });
  assert.ok(segments.length >= 1);
});

test("observable: windows that cut a night at either end", () => {
  checkSegments({ startMs: utc("2027-01-14T16:00Z"), endMs: utc("2027-01-14T17:00Z"), raDeg: 84, decDeg: 0, site: LADAKH });
  checkSegments({ startMs: utc("2027-01-14T18:00Z"), endMs: utc("2027-01-15T03:00Z"), raDeg: 155, decDeg: -10, site: LADAKH });
});

test("observable: nothing in daylight, and nothing for a star that never rises high enough", () => {
  // 78.96 E: local noon is about 06:45 UTC, so 05:00-08:00 UTC is full day.
  assert.deepEqual(sky.observable({ startMs: utc("2027-01-14T05:00Z"), endMs: utc("2027-01-14T08:00Z"), raDeg: 84, decDeg: 0, site: LADAKH }), []);
  // Highest altitude of dec -40 at latitude 32.78 is 90 - (32.78 + 40) = 17.2 deg, under the 30 deg limit.
  assert.deepEqual(sky.observable({ startMs: utc("2027-01-14T06:00Z"), endMs: utc("2027-01-15T06:00Z"), raDeg: 84, decDeg: -40, site: LADAKH }), []);
});
