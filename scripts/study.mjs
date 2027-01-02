// Counts how many transits need more than one telescope, with the planner's own code.
// Usage: node scripts/study.mjs
// Six places on the Earth, 11 to 25 January 2027, dips of at least 0.5%, star above 30
// degrees, Sun below -12 degrees, and one hour of steady light on each side of the transit.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { COUNT_MIN_DEPTH_PCT, COUNT_START, FIVE_PLACES, countWindow, countedPlanets } from "../src/planner/count.js";
import { eventsBetween, segmentsFrom } from "../src/planner/search.js";
import { coveragePct, toText } from "../src/planner/segments.js";
import { stitch } from "../src/planner/stitch.js";
import { toIsoMinute } from "../src/sky/index.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { startMs: START, endMs: END } = countWindow(COUNT_START);
const PLACES = [{ id: "Ladakh, India", latDeg: 32.78, lonDeg: 78.96, minAltDeg: 30, maxSunAltDeg: -12 }, ...FIVE_PLACES];

const readJson = async (file) => JSON.parse(await readFile(path.join(ROOT, file), "utf8"));
const snapshot = await readJson("src/data/planets.json");
const planets = countedPlanets(snapshot.planets);
const domes = await Promise.all(["tenerife_dome", "nsw_dome", "atacama_dome"].map(async (n) => ({ id: n, ...await readJson(`kit/domes/${n}.json`) })));

const counts = { partly: 0, one: 0, relay: 0, relayWithOverlap: 0 };
const homes = new Map(PLACES.map((p) => [p.id, { partly: 0, alone: 0, joined: 0, joinedWithOverlap: 0 }]));
const demo = { joined: 0, joinedWithOverlap: 0 };
let events = 0;

/** Join the views of several places. The first place, if any, plays the part of home. */
function join(event, home, views) {
  const transit = { transitId: "study", ra: event.planet.raDeg, dec: event.planet.decDeg, window: toText([event])[0] };
  const others = views.filter((v) => v.site !== home?.site);
  const joined = stitch(transit, home ? toText(home.segments) : [], others.map((v) => ({ partnerId: v.site.id, segments: toText(v.segments) })), others.map((v) => v.site));
  return { complete: joined.coveragePct === 100, smooth: joined.coveragePct === 100 && joined.overlaps.every((o) => o.enough) };
}

for (const planet of planets) {
  for (const event of eventsBetween(planet, START, END)) {
    events += 1;
    const views = PLACES.map((site) => ({ site, segments: segmentsFrom(site, event) })).filter((v) => v.segments.length);
    if (!views.length) continue;
    counts.partly += 1;
    const isAlone = (v) => coveragePct(event, v.segments) === 100;
    const together = join(event, null, views);
    if (views.some(isAlone)) counts.one += 1;
    else if (together.complete) {
      counts.relay += 1;
      if (together.smooth) counts.relayWithOverlap += 1;
    }
    for (const view of views) {
      const home = homes.get(view.site.id);
      home.partly += 1;
      if (isAlone(view)) { home.alone += 1; continue; }
      const joined = join(event, view, views);
      if (joined.complete) home.joined += 1;
      if (joined.smooth) home.joinedWithOverlap += 1;
    }
    const ladakh = views.find((v) => v.site === PLACES[0]);
    if (ladakh && !isAlone(ladakh)) {
      const able = domes.filter((d) => planet.vmag <= d.faintestVmag && planet.depthPct >= d.minDepthPct);
      const joined = join(event, ladakh, [ladakh, ...able.map((site) => ({ site, segments: segmentsFrom(site, event) }))]);
      if (joined.complete) demo.joined += 1;
      if (joined.smooth) demo.joinedWithOverlap += 1;
    }
  }
}

const ladakh = homes.get(PLACES[0].id);
const row = (label, value) => console.log(`| ${label} | ${value} |`);
console.log(`Planet snapshot of ${snapshot.retrieved}: ${planets.length} planets with V under 13.5 and dips of at least ${COUNT_MIN_DEPTH_PCT}%.`);
console.log(`${events} transits have their middle between ${toIsoMinute(START)} and ${toIsoMinute(END)}.\n`);
row("", "Transits");
console.log("|---|---:|");
row("At least partly visible from some site", counts.partly);
row("Complete from one site", counts.one);
row("Complete only if sites hand over", counts.relay);
row("Complete from Ladakh alone", ladakh.alone);
row("Complete from Ladakh with partners", ladakh.alone + ladakh.joined);
console.log(`\nWith at least 20 shared minutes at every handover: ${counts.relayWithOverlap} of the ${counts.relay}, and ${ladakh.joinedWithOverlap} of the ${ladakh.joined} that partners add for Ladakh.`);
console.log(`From Ladakh with only the three demo domes, by sky and telescope limits: ${demo.joined} more complete, ${demo.joinedWithOverlap} of them with 20 shared minutes.\n`);
console.log("| Home | Partly or fully visible | Complete alone | Added by partners |");
console.log("|---|---:|---:|---:|");
for (const [id, h] of homes) console.log(`| ${id} | ${h.partly} | ${h.alone} | ${h.joined} |`);
