// Counts how many transits a telescope can record from start to finish, alone and with others.
// The page, the Dome Kit's form and scripts/study.mjs all use it. Pure, apart from its pauses.
import { DAY_MS } from "../sky/index.js";
import { eventsBetween, segmentsFrom } from "./search.js";
import { clip, coveragePct, toText } from "./segments.js";
import { stitch } from "./stitch.js";

/** The two weeks the README, the study and the page are about. */
export const COUNT_START = Date.UTC(2027, 0, 11);
export const COUNT_DAYS = 14;
export const COUNT_MIN_DEPTH_PCT = 0.5;

const LIMITS = { minAltDeg: 30, maxSunAltDeg: -12 };
const place = (id, latDeg, lonDeg) => ({ id, latDeg, lonDeg, ...LIMITS });
/** Five places around the world that stand for partners. */
export const FIVE_PLACES = [
  place("Tenerife, Spain", 28.3, -16.51), place("Sutherland, South Africa", -32.38, 20.81),
  place("New South Wales, Australia", -31.27, 149.06), place("Arizona, United States", 31.96, -111.6),
  place("Coquimbo, Chile", -30.17, -70.81),
];

/** The two weeks to count: the published ones, and once they are over, the next two from today. */
export function countWindow(now = Date.now()) {
  const over = now >= COUNT_START + COUNT_DAYS * DAY_MS;
  const startMs = over ? Math.floor(now / DAY_MS) * DAY_MS : COUNT_START;
  return { startMs, endMs: startMs + COUNT_DAYS * DAY_MS };
}

export const countedPlanets = (planets) => planets.filter((p) => p.depthPct >= COUNT_MIN_DEPTH_PCT);

/** Whether a dome's telescope can record this planet at all. */
export const canTake = (dome, planet) => planet.vmag <= (dome.faintestVmag ?? Infinity) && planet.depthPct >= (dome.minDepthPct ?? 0);

/** Run `visit` for every transit in the window, and let the page breathe between planets. */
async function eachTransit(planets, { startMs, endMs }, { pause, signal }, visit) {
  for (const planet of countedPlanets(planets)) {
    await pause?.();
    if (signal?.aborted) return false;
    for (const event of eventsBetween(planet, startMs, endMs)) visit(event, planet);
  }
  return true;
}

/** How a home part and its partners join: whole or not, and with enough shared minutes or not. */
function join(event, homeSegments, sites) {
  const transit = { transitId: "count", ra: event.planet.raDeg, dec: event.planet.decDeg, window: toText([event])[0] };
  const answers = sites.map((site) => ({ partnerId: site.id, segments: toText(segmentsFrom(site, event)) })).filter((a) => a.segments.length);
  const joined = stitch(transit, toText(homeSegments), answers, sites);
  const whole = joined.coveragePct === 100;
  return { whole, smooth: whole && joined.overlaps.every((o) => o.enough) };
}

/**
 * Count for one home. Resolves to { planets, alone, withDomes, together, sharing }, or null if
 * stopped. `sharing` is the part of `together` that has enough shared minutes at each handover.
 */
export async function countFrom(home, { planets, domes, window = countWindow(), ...run }) {
  const count = { planets: countedPlanets(planets).length, alone: 0, withDomes: 0, together: 0, sharing: 0 };
  const done = await eachTransit(planets, window, run, (event, planet) => {
    const segments = segmentsFrom(home, event);
    if (!segments.length) return;
    const alone = coveragePct(event, segments) === 100;
    const all = alone || join(event, segments, FIVE_PLACES);
    if (alone) count.alone += 1;
    if (alone || join(event, segments, domes.filter((d) => canTake(d, planet))).whole) count.withDomes += 1;
    if (alone || all.whole) count.together += 1;
    if (alone || all.smooth) count.sharing += 1;
  });
  return done ? count : null;
}

/** How many transits these domes can record whole between them, before and after one more joins. */
export async function countJoining(newcomer, { planets, domes, window = countWindow(), ...run }) {
  const count = { before: 0, after: 0 };
  const seen = (site, event) => (canTake(site, event.planet) ? clip(event, segmentsFrom(site, event)) : []);
  const done = await eachTransit(planets, window, run, (event) => {
    const views = domes.flatMap((d) => seen(d, event));
    const before = coveragePct(event, views) === 100;
    if (before) count.before += 1;
    if (before || coveragePct(event, [...views, ...seen(newcomer, event)]) === 100) count.after += 1;
  });
  return done ? count : null;
}
