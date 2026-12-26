// What this dome can do and when: its limits, the sky at its place, its closed nights, its
// bookings and the cloud forecast. The page, its assistant and other sites' agents all use
// these functions, so they all get the same answer.
import { DAY_MS, MINUTE_MS, observable, parseUtc, solarNoon, toIsoMinute, visibility } from "./sky/index.js";
import { cloudCover } from "./weather.js";

const NETWORK = "@@dome.network@@";
const HOLDS_KEY = "dome.holds";
// The longest transit in the planner's list, with its hour on each side, needs 25 hours.
const MAX_WINDOW_MS = 26 * 60 * MINUTE_MS;
const SAME_STAR_DEG = 0.02;

let settings = null;

/** This dome's settings, from dome.json next to this file. */
export function loadDome() {
  settings ??= (async () => {
    const url = new URL("./dome.json", import.meta.url);
    if (url.protocol === "file:") {
      const { readFile } = await import("node:fs/promises");
      return JSON.parse(await readFile(url, "utf8"));
    }
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Could not load dome.json (${response.status}).`);
    return response.json();
  })();
  settings.catch(() => { settings = null; });
  return settings;
}

/** The public facts about the telescope. */
export function describeDome({ label, demo, area, apertureCm, minAltDeg, maxSunAltDeg, faintestVmag, minDepthPct, closedNights }) {
  return { label, demo, area, apertureCm, limits: { minAltDeg, maxSunAltDeg, faintestVmag, minDepthPct, closedNights } };
}

/* ---------- checking a request ---------- */

const refuse = (reason, field) => ({ ok: false, reason, field });
const between = (value, low, high) => Number.isFinite(value) && value >= low && value <= high;

/** Read a position and a window. Returns { ok: true, raDeg, decDeg, startMs, endMs } or a refusal. */
function readWindow({ raDeg, decDeg, start, end }) {
  if (!between(raDeg, 0, 360)) return refuse("Right ascension must be from 0 to 360 degrees.", "raDeg");
  if (!between(decDeg, -90, 90)) return refuse("Declination must be from -90 to 90 degrees.", "decDeg");
  const [startMs, endMs] = [parseUtc(start), parseUtc(end)];
  if (Number.isNaN(startMs)) return refuse("Give the start in UTC, such as 2027-01-14T21:35Z.", "start");
  if (Number.isNaN(endMs)) return refuse("Give the end in UTC, such as 2027-01-15T00:50Z.", "end");
  if (endMs <= startMs) return refuse("The end must be after the start.", "end");
  if (endMs - startMs > MAX_WINDOW_MS) return refuse("Ask for at most 26 hours at a time.", "end");
  if (endMs <= Date.now()) return refuse("That time is already past.", "end");
  return { ok: true, raDeg, decDeg, startMs, endMs };
}

/** What the telescope itself rules out: a star too faint, or a dip too shallow. */
function beyondLimits(dome, { vmag, depthPct }) {
  const limits = [];
  if (vmag > dome.faintestVmag) limits.push(`Too faint: V ${vmag} is past our limit of V ${dome.faintestVmag} with a ${dome.apertureCm} cm telescope`);
  if (depthPct < dome.minDepthPct) limits.push(`Too shallow: a ${depthPct}% dip is under our limit of ${dome.minDepthPct}%`);
  return limits;
}

/** Take some stretches of time out of others. */
function without(list, taken) {
  return taken.reduce((left, t) => left.flatMap((s) => {
    if (t.endMs <= s.startMs || t.startMs >= s.endMs) return [s];
    return [{ startMs: s.startMs, endMs: t.startMs }, { startMs: t.endMs, endMs: s.endMs }].filter((p) => p.endMs > p.startMs);
  }), list);
}

const clock = (ms) => toIsoMinute(ms).slice(11, 16);
const spanText = (s) => `${clock(s.startMs)} to ${clock(s.endMs)} UTC`;

/** A closed night runs from noon to noon by the Sun here, and is named by its evening's date. */
const closedSpans = (dome) => (dome.closedNights ?? []).map((date) => {
  const startMs = solarNoon(Date.parse(date), dome.lonDeg);
  return { date, startMs, endMs: startMs + DAY_MS };
});

/** Say what hides the star outside the stretches when it can be observed. */
function skyReasons(dome, window, open) {
  const state = visibility({ ...window, site: dome, nearMs: (window.startMs + window.endMs) / 2 });
  return without([window], open).filter((gap) => gap.endMs - gap.startMs >= MINUTE_MS).map((gap) => {
    const [first, last] = [state(gap.startMs + 30000), state(gap.endMs - 30000)];
    const causes = [];
    if (!first.dark || !last.dark) causes.push(`daylight or twilight here, with the Sun above ${dome.maxSunAltDeg}°`);
    if (!first.up || !last.up) causes.push(`the star is below our ${dome.minAltDeg}° limit`);
    return `${spanText(gap)}: ${causes.join(", and ") || "the star is never high enough while it is dark"}`;
  });
}

/**
 * Work out what the sky, the closed nights and the bookings leave of a window.
 * Segments are whole minutes, trimmed inwards.
 */
function openTimes(dome, window) {
  const inSky = observable({ ...window, site: dome })
    .map((s) => ({ startMs: Math.ceil(s.startMs / MINUTE_MS) * MINUTE_MS, endMs: Math.floor(s.endMs / MINUTE_MS) * MINUTE_MS }))
    .filter((s) => s.endMs > s.startMs);
  const reasons = skyReasons(dome, window, inSky);
  const touches = (s) => inSky.some((o) => s.startMs < o.endMs && s.endMs > o.startMs);
  const closed = closedSpans(dome).filter(touches);
  for (const night of closed) reasons.push(`Closed on the night of ${night.date}`);
  // A time already held for this same star is not in the way of asking about it again.
  const booked = holds.list()
    .filter((h) => Math.abs(h.raDeg - window.raDeg) > SAME_STAR_DEG || Math.abs(h.decDeg - window.decDeg) > SAME_STAR_DEG)
    .map((h) => ({ startMs: parseUtc(h.start), endMs: parseUtc(h.end) }))
    .filter(touches);
  for (const hold of booked) reasons.push(`Already booked from ${spanText(hold)}`);
  const past = [{ startMs: window.startMs, endMs: Math.ceil(Date.now() / MINUTE_MS) * MINUTE_MS }].filter(touches);
  for (const { endMs } of past) reasons.push(`Already past: the time before ${clock(endMs)} UTC`);
  return { segments: without(inSky, [...closed, ...booked, ...past]), reasons };
}

const toText = (list) => list.map((s) => ({ start: toIsoMinute(s.startMs), end: toIsoMinute(s.endMs) }));

/**
 * Say whether this telescope can observe a star in a window, and when.
 *
 * Returns { canHelp, segments, reasons, cloudPct, weatherSource }. `reasons` explains every
 * part of the window that is not offered. cloudPct is null when there is no forecast; then
 * weatherNote says why. A request that makes no sense also has ok false, reason and field.
 */
export async function checkWindow(dome, args) {
  const nothing = { canHelp: false, segments: [], reasons: [], cloudPct: null, weatherSource: null };
  let window = readWindow(args);
  if (window.ok && !between(args.vmag, -2, 30)) window = refuse("Give the star's V magnitude, such as 12.3.", "vmag");
  if (window.ok && !between(args.depthPct, 0, 100)) window = refuse("Give the depth in percent, such as 2.6.", "depthPct");
  if (!window.ok) return { ...nothing, reasons: [window.reason], ...window };
  const limits = beyondLimits(dome, args);
  const { segments, reasons } = openTimes(dome, window);
  if (limits.length || !segments.length) return { ...nothing, reasons: [...limits, ...reasons] };
  const cloud = await cloudCover({ latDeg: dome.latDeg, lonDeg: dome.lonDeg, startMs: segments[0].startMs, endMs: segments.at(-1).endMs });
  return {
    canHelp: true, segments: toText(segments), reasons, cloudPct: cloud.pct, weatherSource: cloud.source,
    ...(cloud.reason ? { weatherNote: cloud.reason } : {}),
  };
}

/** Check a request to hold time. Returns { ok: true } or a refusal. Changes nothing. */
export function checkHold(dome, args) {
  const window = readWindow(args);
  if (!window.ok) return window;
  const limits = beyondLimits(dome, args);
  if (limits.length) return refuse(`${limits.join(". ")}.`, "vmag");
  const mine = holds.list().find((h) => parseUtc(h.start) < window.endMs && parseUtc(h.end) > window.startMs);
  if (mine) return refuse(`That time overlaps hold ${mine.reference}, from ${mine.start} to ${mine.end}.`, "start");
  const { segments, reasons } = openTimes(dome, window);
  const missing = without([window], segments).reduce((sum, s) => sum + s.endMs - s.startMs, 0);
  if (missing > MINUTE_MS) return refuse(`We cannot observe for all of that time. ${reasons.join(". ")}.`, "start");
  return { ok: true };
}

/* ---------- times held in this browser ---------- */

let inMemory = [];

/** The browser's storage, or null in Node, in private mode and where storage is blocked. */
function storage() {
  try { return globalThis.window?.localStorage ?? null; } catch { return null; }
}

const isHold = (h) => typeof h?.reference === "string" && Number.isFinite(h.raDeg) && Number.isFinite(h.decDeg)
  && parseUtc(h.end) > parseUtc(h.start) && typeof h.contact === "string";

/** A random name such as TD-7K2M9, without letters and digits that look alike. */
function newReference() {
  const letters = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
  const initials = NETWORK.split("_").map((word) => word[0]).join("").slice(0, 4).toUpperCase();
  const random = crypto.getRandomValues(new Uint32Array(5));
  return `${initials}-${Array.from(random, (n) => letters[n % letters.length]).join("")}`;
}

/** Times held at this dome. They are kept in this browser only: this site has no server. */
export const holds = {
  list() {
    try {
      const kept = JSON.parse(storage()?.getItem(HOLDS_KEY) ?? "null");
      if (Array.isArray(kept)) return kept.filter(isHold);
    } catch { /* Damaged or blocked storage counts as empty. */ }
    return inMemory.map((h) => ({ ...h }));
  },

  /** Keep a hold. Returns { reference, start, end }, without the contact name. */
  add({ raDeg, decDeg, start, end, contact = "" }) {
    const hold = { reference: newReference(), raDeg, decDeg, start: toIsoMinute(parseUtc(start)), end: toIsoMinute(parseUtc(end)), contact: String(contact).trim().slice(0, 80) };
    inMemory = [...holds.list(), hold];
    try { storage()?.setItem(HOLDS_KEY, JSON.stringify(inMemory)); } catch { /* Kept until this page closes. */ }
    return { reference: hold.reference, start: hold.start, end: hold.end };
  },
};
