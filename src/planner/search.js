// Finds transits and works out how much of each one a site can see. Pure: data in, results out.
import { MINUTE_MS, bjdTdbToUtcMs, moon, msToJd, observable, parseDate, solarNoon, tdbMinusUtc, toIsoMinute, visibility, DAY_MS } from "../sky/index.js";
import { clip, coveragePct, gapsIn, minutesOf, toText, union, wholeMinutes } from "./segments.js";
import { stitch } from "./stitch.js";

/** Steady starlight wanted on each side of a transit, in minutes. */
export const BASELINE_MIN = 60;
export const LIMITS = { maxNights: 14, maxVmag: 13.5, minDepthPct: 0.4, maxResults: 12 };
/** The years the planet list and the sky formulas are good for. */
const FIRST_MS = Date.UTC(2017, 0, 1);
const LAST_MS = Date.UTC(2050, 0, 1);
/** Above this timing uncertainty, the page warns that the event may miss its window. */
export const STALE_MIN = 15;

// Altitudes change slowly, and each edge is refined to the second, so a coarse grid is enough.
const STEP_MS = 5 * MINUTE_MS;
const toMinute = (ms) => Math.round(ms / MINUTE_MS) * MINUTE_MS;
const round = (value, digits) => Number(value.toFixed(digits));

export const transitIdOf = (planet, epoch) => `${planet.slug}@${epoch}`;

/** Rebuild one transit from its id. Null when the id names no planet or no whole epoch. */
export function eventFromId(planets, transitId) {
  const match = /^([a-z0-9-]{1,60})@(-?\d{1,6})$/.exec(String(transitId));
  const planet = match && planets.find((p) => p.slug === match[1]);
  if (!planet) return null;
  const event = eventAt(planet, Number(match[2]));
  return event.midMs >= FIRST_MS && event.midMs <= LAST_MS ? event : null;
}

/** One transit: its times in UTC, its window to the minute, and how far the timing may have drifted. */
export function eventAt(planet, epoch) {
  const midMs = bjdTdbToUtcMs(planet.midBjdTdb + epoch * planet.periodD, planet.raDeg, planet.decDeg);
  const half = planet.durationH * 30 * MINUTE_MS;
  const { midErrD, periodErrD } = planet;
  return {
    planet, epoch, midMs,
    ingressMs: midMs - half, egressMs: midMs + half,
    startMs: toMinute(midMs - half - BASELINE_MIN * MINUTE_MS),
    endMs: toMinute(midMs + half + BASELINE_MIN * MINUTE_MS),
    uncertaintyMin: midErrD === null || periodErrD === null ? null : Math.hypot(midErrD, epoch * periodErrD) * 1440,
  };
}

/** Every transit of a planet whose middle falls in a range of time. */
export function eventsBetween(planet, startMs, endMs) {
  const cycle = (ms) => (msToJd(ms) + tdbMinusUtc(ms) / 86400 - planet.midBjdTdb) / planet.periodD;
  // Light travel time shifts an event by up to 8.4 minutes, so look a little wider first.
  const margin = 10 * MINUTE_MS;
  const events = [];
  for (let epoch = Math.ceil(cycle(startMs - margin)); epoch <= cycle(endMs + margin); epoch += 1) {
    const event = eventAt(planet, epoch);
    if (event.midMs >= startMs && event.midMs < endMs) events.push(event);
  }
  return events;
}

/** The parts of an event's window that a site can observe, in whole minutes. */
export function segmentsFrom(site, event) {
  const { raDeg, decDeg } = event.planet;
  return wholeMinutes(observable({ startMs: event.startMs, endMs: event.endMs, raDeg, decDeg, site, stepMs: STEP_MS }));
}

const clock = (ms) => toIsoMinute(ms).slice(11, 16);

/** Say what ends or delays the view at each gap: the Sun, or the star's height. */
export function explainGaps(site, event, segments) {
  const { raDeg, decDeg } = event.planet;
  const state = visibility({ raDeg, decDeg, site, nearMs: event.midMs });
  const height = `${site.minAltDeg}°`;
  return gapsIn(event, segments).map((gap) => {
    const ends = gap.startMs > event.startMs;
    const begins = gap.endMs < event.endMs;
    // Look just inside the gap, next to the part that can be seen.
    const near = state(ends ? gap.startMs + 90000 : begins ? gap.endMs - 90000 : (gap.startMs + gap.endMs) / 2);
    const cause = near.dark ? "star_low" : "daylight";
    let text;
    if (!ends && !begins) text = near.dark ? `the star stays below ${height}` : "it is not dark at any useful time";
    else if (ends && begins) text = `${near.dark ? `the star is below ${height}` : "it is not dark"} from ${clock(gap.startMs)} to ${clock(gap.endMs)} UTC`;
    else if (ends) text = near.dark ? `the star drops below ${height} at ${clock(gap.startMs)} UTC` : `dawn arrives at ${clock(gap.startMs)} UTC`;
    else text = near.dark ? `the star is not above ${height} until ${clock(gap.endMs)} UTC` : `it is not dark until ${clock(gap.endMs)} UTC`;
    return { ...gap, cause, text };
  });
}

/** The public form of a transit, as search results show it. `site` is null when no home is known. */
export function describeTransit(event, site, segments) {
  const { planet } = event;
  const why = site ? explainGaps(site, event, segments).map((g) => g.text).join(", and ") : "";
  return {
    transitId: transitIdOf(planet, event.epoch),
    planet: planet.name, star: planet.star, vmag: planet.vmag, depthPct: planet.depthPct,
    window: { start: toIsoMinute(event.startMs), end: toIsoMinute(event.endMs) },
    homeCoverage: site ? coveragePct(event, segments) : null,
    homeSegments: toText(segments),
    timingUncertaintyMin: event.uncertaintyMin === null ? null : round(event.uncertaintyMin, 1),
    whyPartial: why || null,
  };
}

/** Everything known about one transit: the search result plus position, times, gaps, Moon and paper. */
export function describeDetail(event, site) {
  const { planet } = event;
  const segments = site ? segmentsFrom(site, event) : [];
  const { illumination, separationDeg } = moon(event.midMs, planet.raDeg, planet.decDeg);
  const gaps = site ? explainGaps(site, event, segments).map((g) => ({ ...toText([g])[0], cause: g.cause })) : [];
  return {
    ...describeTransit(event, site, segments),
    ra: planet.raDeg, dec: planet.decDeg,
    ingress: toIsoMinute(event.ingressMs), mid: toIsoMinute(event.midMs), egress: toIsoMinute(event.egressMs),
    gaps,
    moon: { illumination: round(illumination, 2), separationDeg: Math.round(separationDeg) },
    reference: planet.reference,
    timingNote: timingNote(event),
  };
}

function timingNote(event) {
  const notes = [];
  if (event.uncertaintyMin === null) notes.push("The paper gives no error bars, so the timing uncertainty is unknown.");
  else if (event.uncertaintyMin > STALE_MIN) notes.push(`The timing could be off by ${Math.round(event.uncertaintyMin)} minutes, so the event may fall outside the window.`);
  if (event.planet.timeNote) notes.push(event.planet.timeNote);
  return notes.join(" ") || null;
}

/** Check search options. Returns { options } with defaults filled in, or { reason, field }. */
export function checkOptions({ fromDate, nights = 7, show = "all", maxVmag, minDepthPct } = {}) {
  const dateMs = parseDate(fromDate);
  if (Number.isNaN(dateMs)) return { reason: "Give the first night as a real date, such as 2027-01-14.", field: "fromDate" };
  if (dateMs < FIRST_MS || dateMs > LAST_MS) return { reason: "Choose a date from 2017 to 2049.", field: "fromDate" };
  if (!Number.isInteger(nights) || nights < 1 || nights > LIMITS.maxNights) return { reason: `Choose 1 to ${LIMITS.maxNights} nights.`, field: "nights" };
  if (!["all", "need_partner", "complete"].includes(show)) return { reason: "Show must be all, need_partner or complete.", field: "show" };
  const vmag = maxVmag ?? LIMITS.maxVmag;
  if (!Number.isFinite(vmag) || vmag < 1 || vmag > 30) return { reason: "Give the faintest star as a V magnitude, such as 12.5.", field: "maxVmag" };
  const depth = minDepthPct ?? LIMITS.minDepthPct;
  if (!Number.isFinite(depth) || depth < 0 || depth > 100) return { reason: "Give the smallest dip as a percentage, such as 0.5.", field: "minDepthPct" };
  return { options: { fromDate, nights, show, maxVmag: vmag, minDepthPct: depth } };
}

/** Which of the two sky limits leaves less of a window: used when a site sees none of it. */
function blockerOf(site, event) {
  const state = visibility({ raDeg: event.planet.raDeg, decDeg: event.planet.decDeg, site, nearMs: event.midMs });
  let dark = 0;
  let up = 0;
  for (let ms = event.startMs; ms <= event.endMs; ms += STEP_MS) {
    const now = state(ms);
    if (now.dark) dark += 1;
    if (now.up) up += 1;
  }
  return dark <= up ? "daylight" : "altitude";
}

function noteFor(removed, seen, options, site) {
  const [reason, sum] = Object.entries(removed).sort((a, b) => b[1] - a[1])[0];
  const count = Math.round(sum);
  if (!count) return "No planet in the list transits in these nights. Search more nights.";
  const text = {
    brightness: `The brightness limit (V ${options.maxVmag}) removed the most`,
    depth: `The depth limit (${options.minDepthPct}%) removed the most`,
    daylight: "Daylight removed the most",
    altitude: `The altitude limit (${site ? `${site.minAltDeg}°` : "of each dome"}) removed the most`,
    show: {
      need_partner: "The \"needs a partner\" filter removed the most",
      complete: "The \"complete\" filter removed the most",
      all: "The filter removed the most",
    }[options.show],
  }[reason];
  const remedy = {
    brightness: "Allow fainter stars",
    depth: "Allow smaller dips",
    daylight: "Search more nights, or another month",
    altitude: "Allow a lower altitude, or search more nights",
    show: "Show all transits instead",
  }[reason];
  return `${text}: ${count} of about ${Math.round(seen)} transits. ${remedy}.`;
}

/**
 * Find transits in whole nights, best first.
 *
 * `site` is the home telescope, or null to ask what the partners can cover between them.
 * `options` holds fromDate, nights, show, maxVmag, minDepthPct, and optionally `partners`
 * (the directory, used to put transits the partners could complete first) and `limit`.
 * When the nights include now, transits that are already over are left out.
 */
export function findTransits(planets, site, options) {
  const checked = checkOptions(options);
  if (!checked.options) return { total: 0, transits: [], note: checked.reason, ...checked };
  const { fromDate, nights, show, maxVmag, minDepthPct } = checked.options;
  const partners = options.partners ?? [];
  const startMs = solarNoon(parseDate(fromDate), site?.lonDeg ?? 0);
  const endMs = startMs + nights * DAY_MS;
  const nowMs = Date.now();
  const overBefore = startMs < nowMs && nowMs < endMs ? nowMs : -Infinity;
  const removed = { brightness: 0, depth: 0, daylight: 0, altitude: 0, show: 0 };
  let seen = 0;
  const found = [];
  for (const planet of planets) {
    if (planet.vmag > maxVmag || planet.depthPct < minDepthPct) {
      const count = nights / planet.periodD;
      removed[planet.vmag > maxVmag ? "brightness" : "depth"] += count;
      seen += count;
      continue;
    }
    for (const event of eventsBetween(planet, startMs, endMs)) {
      if (event.endMs <= overBefore) continue;
      seen += 1;
      const result = site ? fromHome(event, site, partners, show) : fromPartners(event, partners, show);
      if (result.removedBy) removed[result.removedBy] += 1; else found.push(result);
    }
  }
  found.sort((a, b) => b.tier - a.tier || b.score - a.score || a.event.startMs - b.event.startMs);
  const transits = found.slice(0, options.limit ?? LIMITS.maxResults).map((r) => r.describe());
  return { total: found.length, transits, note: found.length ? "" : noteFor(removed, seen, checked.options, site) };
}

/**
 * How clearly the dip should show: deeper, longer and brighter are better. A stale timing
 * and a bright Moon close by count against it. Used only to put results in order.
 */
function signalOf({ planet, midMs, uncertaintyMin }) {
  let signal = planet.depthPct * Math.sqrt(planet.durationH) * 10 ** (-0.2 * (planet.vmag - 10));
  if (uncertaintyMin === null || uncertaintyMin > STALE_MIN) signal /= 4;
  const { illumination, separationDeg } = moon(midMs, planet.raDeg, planet.decDeg);
  return illumination > 0.5 && separationDeg < 30 ? signal / 2 : signal;
}

const wanted = (show, coverage) => show === "all" || (show === "complete") === (coverage === 100);

function fromHome(event, site, partners, show) {
  const segments = segmentsFrom(site, event);
  if (!segments.length) return { removedBy: blockerOf(site, event) };
  const coverage = coveragePct(event, segments);
  if (!wanted(show, coverage)) return { removedBy: "show" };
  const transit = describeTransit(event, site, segments);
  if (coverage === 100) return { event, tier: 3, score: signalOf(event), describe: () => ({ ...transit, reachPct: 100 }) };
  // What the sky alone would allow if every partner said yes. Only the partners know the rest.
  const answers = partners.map((p) => ({ partnerId: p.id, segments: toText(segmentsFrom(p, event)) }));
  const best = stitch({ ...transit, ra: event.planet.raDeg, dec: event.planet.decDeg }, transit.homeSegments, answers, partners);
  const joined = best.verdict === "complete";
  return {
    event,
    tier: joined && best.overlaps.every((o) => o.enough) ? 2 : joined ? 1 : 0,
    // A sliver at home is a poor start for a handover.
    score: signalOf(event) * Math.min(1, coverage / 30),
    describe: () => ({ ...transit, reachPct: best.coveragePct }),
  };
}

function fromPartners(event, partners, show) {
  const views = partners.map((p) => ({ id: p.id, label: p.label, segments: segmentsFrom(p, event), site: p })).filter((v) => v.segments.length);
  if (!views.length) return { removedBy: partners.length ? blockerOf(partners[0], event) : "altitude" };
  const together = union(clip(event, views.flatMap((v) => v.segments)));
  const coverage = coveragePct(event, together);
  const alone = views.some((v) => coveragePct(event, v.segments) === 100);
  const keep = show === "all" || (coverage === 100 && (show === "complete" || !alone));
  if (!keep) return { removedBy: "show" };
  return {
    event,
    tier: coverage === 100 ? 1 : 0,
    score: signalOf(event) * (minutesOf(together) / minutesOf([event])),
    describe: () => ({
      ...describeTransit(event, null, []),
      domesCoverage: coverage,
      domes: views.map((v) => ({ id: v.id, label: v.label, segments: toText(v.segments) })),
    }),
  };
}
