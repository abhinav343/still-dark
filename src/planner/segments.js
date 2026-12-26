// Arithmetic on stretches of time, { startMs, endMs }, and their text form, { start, end } in UTC.
import { MINUTE_MS, parseUtc, toIsoMinute } from "../sky/index.js";

export const minutesOf = (list) => list.reduce((sum, s) => sum + (s.endMs - s.startMs) / MINUTE_MS, 0);
export const toText = (list) => list.map((s) => ({ start: toIsoMinute(s.startMs), end: toIsoMinute(s.endMs) }));
export const fromText = (list) => list.map((s) => ({ startMs: parseUtc(s.start), endMs: parseUtc(s.end) }));

/** Trim to whole minutes inside each stretch, so no plan promises a minute that is not there. */
export const wholeMinutes = (list) => list
  .map((s) => ({ startMs: Math.ceil(s.startMs / MINUTE_MS) * MINUTE_MS, endMs: Math.floor(s.endMs / MINUTE_MS) * MINUTE_MS }))
  .filter((s) => s.endMs > s.startMs);

/** Join stretches that touch or overlap, in time order. */
export function union(list) {
  const joined = [];
  for (const s of [...list].sort((a, b) => a.startMs - b.startMs)) {
    const last = joined.at(-1);
    if (last && s.startMs <= last.endMs) last.endMs = Math.max(last.endMs, s.endMs);
    else joined.push({ startMs: s.startMs, endMs: s.endMs });
  }
  return joined;
}

/** What is left of a window once the given stretches are taken out. */
export function gapsIn(window, list) {
  const gaps = [];
  let from = window.startMs;
  for (const s of union(list)) {
    if (s.startMs > from) gaps.push({ startMs: from, endMs: Math.min(s.startMs, window.endMs) });
    from = Math.max(from, s.endMs);
  }
  if (from < window.endMs) gaps.push({ startMs: from, endMs: window.endMs });
  return gaps.filter((g) => g.endMs > g.startMs);
}

/** Cut stretches to a window. */
export const clip = (window, list) => list
  .map((s) => ({ startMs: Math.max(s.startMs, window.startMs), endMs: Math.min(s.endMs, window.endMs) }))
  .filter((s) => s.endMs > s.startMs);

/** Minutes of `list` that lie outside `allowed`. */
export const minutesOutside = (list, allowed) => list.reduce((sum, s) => sum + minutesOf(gapsIn(s, clip(s, allowed))), 0);

/** Share of a window that is covered, in percent. Only a window with no gap at all gives 100. */
export function coveragePct(window, list) {
  const missing = minutesOf(gapsIn(window, list));
  if (missing === 0) return 100;
  return Math.min(99, Math.round(100 * (1 - missing / minutesOf([window]))));
}
