// Joins the home part of a transit with the partners' answers, after checking each answer
// against our own geometry. Pure: the same input always gives the same handover.
import { MINUTE_MS, observable, toIsoMinute } from "../sky/index.js";
import { clip, coveragePct, fromText, gapsIn, minutesOf, minutesOutside, toText, union } from "./segments.js";

/** Shared minutes two telescopes need to put their brightness on one scale. */
export const MIN_OVERLAP_MIN = 20;
/** How far a partner's claim may differ from our own geometry, in minutes. */
export const CLAIM_TOLERANCE_MIN = 5;

/** A short name for a result, the same for the same content (FNV-1a). */
function shortHash(text) {
  let hash = 0x811c9dc5;
  for (const char of text) hash = Math.imul(hash ^ char.codePointAt(0), 0x01000193) >>> 0;
  return hash.toString(36).padStart(7, "0");
}

const clock = (ms) => toIsoMinute(ms).slice(11, 16);
const cloudOf = (value) => (Number.isFinite(value) && value >= 0 && value <= 100 ? Math.round(value) : null);

/** Compare one partner's offer with the sky at the place our own directory gives for it. */
function checkClaim(transit, window, answer, partner) {
  const claimed = fromText(answer.segments ?? []);
  if (claimed.some((s) => !(s.endMs > s.startMs))) {
    return { agrees: false, note: "Its times could not be read.", segments: [] };
  }
  const inside = union(clip(window, claimed));
  if (!inside.length) {
    return { agrees: true, note: claimed.length ? "It offers no time inside this window." : "It offers no time.", segments: [] };
  }
  const possible = observable({ ...window, raDeg: transit.ra, decDeg: transit.dec, site: partner, stepMs: 5 * MINUTE_MS });
  const wrong = Math.round(minutesOutside(inside, possible));
  if (wrong > CLAIM_TOLERANCE_MIN) {
    const seen = possible.length ? `only ${possible.map((s) => `${clock(s.startMs)} to ${clock(s.endMs)} UTC`).join(" and ")} is possible there` : "nothing is possible there";
    return { agrees: false, note: `For ${wrong} of the ${Math.round(minutesOf(inside))} minutes it offers, the Sun is too high or the star too low. By our geometry, ${seen}.`, segments: [] };
  }
  return { agrees: true, note: "Matches our own geometry.", segments: inside };
}

/** Pick the fewest legs that carry the light curve from one end of the window to the other. */
function relayOf(legs) {
  const chain = [];
  const rest = [...legs];
  while (rest.length) {
    const reached = chain.at(-1)?.endMs ?? -Infinity;
    // Legs that connect to what we have, or else the ones that start soonest after it.
    const useful = rest.filter((l) => l.endMs > reached);
    if (!useful.length) break;
    const soonest = Math.min(...useful.map((l) => l.startMs));
    const connected = useful.filter((l) => l.startMs <= Math.max(reached, soonest));
    // Prefer a leg that shares enough minutes, then the one that lasts longest.
    const roomy = connected.filter((l) => l.startMs <= reached - MIN_OVERLAP_MIN * MINUTE_MS);
    const next = (roomy.length ? roomy : connected).reduce((best, l) => (l.endMs > best.endMs ? l : best));
    chain.push(next);
    rest.splice(rest.indexOf(next), 1);
  }
  return chain;
}

const sharedMinutes = (a, b) => Math.max(0, (Math.min(a.endMs, b.endMs) - Math.max(a.startMs, b.startMs)) / MINUTE_MS);

/** The shared minutes at each handover, and between each extra leg and the leg it best matches. */
function overlapsOf(legs) {
  const chain = relayOf(legs);
  const between = (a, b) => {
    const [from, to] = a.startMs <= b.startMs ? [a, b] : [b, a];
    const minutes = Math.round(sharedMinutes(a, b));
    return { from: from.observer, to: to.observer, minutes, enough: minutes >= MIN_OVERLAP_MIN };
  };
  const pairOf = (o) => [o.from, o.to].sort().join(" ");
  // Every handover counts, also when the same two telescopes hand over twice.
  const handovers = chain.slice(1).map((leg, i) => [chain[i], leg]).filter(([a, b]) => a.observer !== b.observer).map(([a, b]) => between(a, b));
  const known = new Set(handovers.map(pairOf));
  const extra = new Map();
  for (const leg of legs) {
    if (chain.includes(leg)) continue;
    const others = chain.filter((l) => l.observer !== leg.observer);
    if (!others.length) continue;
    const overlap = between(others.reduce((best, l) => (sharedMinutes(l, leg) > sharedMinutes(best, leg) ? l : best)), leg);
    const pair = pairOf(overlap);
    if (!known.has(pair) && !(extra.get(pair)?.minutes >= overlap.minutes)) extra.set(pair, overlap);
  }
  return [...handovers, ...extra.values()];
}

/**
 * Build a handover.
 *
 * `transit` needs transitId, ra, dec and window. `homeSegments` is what home can observe.
 * `answers` are { partnerId, segments, cloudPct }; failed and declined answers are skipped.
 * `directory` is our own list of partner places. `homeCloudPct` is optional.
 */
export function stitch(transit, homeSegments, answers, directory, { homeCloudPct = null } = {}) {
  const [window] = fromText([transit.window]);
  const home = clip(window, fromText(homeSegments));
  const legs = home.map((s) => ({ ...s, observer: "home", cloudPct: cloudOf(homeCloudPct) }));
  const checks = [];
  // One answer a partner. If it answered twice, the last one stands.
  const latest = new Map(answers.filter((a) => !a.status || a.status === "answered").map((a) => [a.partnerId, a]));
  for (const [partnerId, answer] of latest) {
    const partner = directory.find((p) => p.id === partnerId);
    if (!partner) {
      checks.push({ partnerId, agrees: false, note: "It is not in our directory, so its answer cannot be checked." });
      continue;
    }
    const offer = answer.canHelp === false ? { ...answer, segments: [] } : answer;
    const { agrees, note, segments } = checkClaim(transit, window, offer, partner);
    checks.push({ partnerId, agrees, note });
    for (const s of segments) legs.push({ ...s, observer: partnerId, cloudPct: cloudOf(answer.cloudPct) });
  }
  legs.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  const gaps = gapsIn(window, legs);
  const coverage = coveragePct(window, legs);
  const gained = minutesOf(gapsIn(window, home)) - minutesOf(gaps);
  const shown = legs.map((l) => ({ observer: l.observer, ...toText([l])[0], cloudPct: l.cloudPct }));
  return {
    handoverId: `h-${shortHash(JSON.stringify([transit.transitId, shown, checks]))}`,
    transitId: transit.transitId,
    legs: shown,
    coveragePct: coverage,
    gaps: toText(gaps),
    overlaps: overlapsOf(legs),
    checks,
    verdict: coverage === 100 ? "complete" : gained >= 1 ? "partial" : "no_help",
  };
}
