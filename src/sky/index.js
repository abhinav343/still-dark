// Sky geometry for planning. Angles are in degrees and times are JavaScript milliseconds, UTC.
// Pure functions: no page, no network. Altitudes leave out refraction, as planners usually do.
import { RAD, earthFromBarycentre, moonPosition, precess, siderealDeg, sunFromBarycentre, sunPosition, unitVector, wrap180 } from "./bodies.js";
import { jdToMs, tdbMinusUtc } from "./time.js";

export { DAY_MS, MINUTE_MS, jdToMs, msToJd, parseDate, parseUtc, solarNoon, tdbMinusUtc, toIsoMinute } from "./time.js";

const AU_LIGHT_SECONDS = 499.004784;
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Seconds that light from a star reaches the solar system's centre of mass after it reaches a point. */
const lightDelay = (point, raDeg, decDeg, ms) => dot(point, unitVector(precess(raDeg, decDeg, ms))) * AU_LIGHT_SECONDS;

/** When an event timed in BJD (TDB) is seen from the Earth, in UTC. */
export function bjdTdbToUtcMs(bjdTdb, raDeg, decDeg) {
  const barycentric = jdToMs(bjdTdb);
  let utc = barycentric - tdbMinusUtc(barycentric) * 1000;
  // The Earth moves about 30 km/s, so one repeat already settles this to a millisecond.
  for (let i = 0; i < 2; i += 1) {
    utc = barycentric - tdbMinusUtc(utc) * 1000 - lightDelay(earthFromBarycentre(utc), raDeg, decDeg, utc) * 1000;
  }
  return utc;
}

/** Turn a heliocentric Julian date into a barycentric one, in the same time scale. */
export function hjdToBjd(hjd, raDeg, decDeg) {
  const ms = jdToMs(hjd);
  return hjd + lightDelay(sunFromBarycentre(ms), raDeg, decDeg, ms) / 86400;
}

const altitudeOf = (position, ms, latDeg, lonDeg) => {
  const hour = (siderealDeg(ms) + lonDeg - position.raDeg) * RAD;
  const lat = latDeg * RAD;
  const dec = position.decDeg * RAD;
  return Math.asin(Math.min(1, Math.max(-1, Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(hour)))) / RAD;
};

export const sunAltitude = (ms, latDeg, lonDeg) => altitudeOf(sunPosition(ms), ms, latDeg, lonDeg);
export const targetAltitude = (ms, raDeg, decDeg, latDeg, lonDeg) => altitudeOf(precess(raDeg, decDeg, ms), ms, latDeg, lonDeg);

/** The Moon's lit fraction, and its distance on the sky from a target, seen from the Earth's centre. */
export function moon(ms, raDeg, decDeg) {
  const at = unitVector(moonPosition(ms));
  const toSun = dot(at, unitVector(sunPosition(ms)));
  const toTarget = dot(at, unitVector(precess(raDeg, decDeg, ms)));
  return {
    illumination: (1 - toSun) / 2,
    separationDeg: Math.acos(Math.min(1, Math.max(-1, toTarget))) / RAD,
  };
}

/** Where on the Earth the Sun is overhead. */
export function subsolarPoint(ms) {
  const { raDeg, decDeg } = sunPosition(ms);
  return { sunLonDeg: wrap180(raDeg - siderealDeg(ms)), sunLatDeg: decDeg };
}

/**
 * Say, for any moment near a window, whether a target can be observed from a site.
 * Returns state(ms) -> { dark, up }. Precession is worked out once, since it is slow.
 */
export function visibility({ raDeg, decDeg, site, nearMs }) {
  const position = precess(raDeg, decDeg, nearMs);
  return (ms) => ({
    dark: sunAltitude(ms, site.latDeg, site.lonDeg) <= site.maxSunAltDeg,
    up: altitudeOf(position, ms, site.latDeg, site.lonDeg) >= site.minAltDeg,
  });
}

/** The parts of a window in which `test(ms)` holds. Edges are found to the second. */
export function spans(startMs, endMs, stepMs, test) {
  const found = [];
  if (!(endMs > startMs) || !(stepMs > 0)) return found;
  const edge = (low, high, lowHolds) => {
    while (high - low > 1000) {
      const middle = (low + high) / 2;
      if (test(middle) === lowHolds) low = middle; else high = middle;
    }
    return Math.round((low + high) / 2);
  };
  let before = startMs;
  let holds = test(startMs);
  let open = holds ? startMs : null;
  while (before < endMs) {
    const now = Math.min(before + stepMs, endMs);
    const next = test(now);
    if (next !== holds) {
      const at = edge(before, now, holds);
      if (next) open = at; else { found.push({ startMs: open, endMs: at }); open = null; }
    }
    before = now;
    holds = next;
  }
  if (open !== null && endMs > open) found.push({ startMs: open, endMs });
  return found;
}

/** The parts of a window in which the sky is dark and the target is high enough at a site. */
export function observable({ startMs, endMs, raDeg, decDeg, site, stepMs = 60000 }) {
  const state = visibility({ raDeg, decDeg, site, nearMs: (startMs + endMs) / 2 });
  return spans(startMs, endMs, stepMs, (ms) => { const { dark, up } = state(ms); return dark && up; });
}

