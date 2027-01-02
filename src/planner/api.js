// The planner, as the page and the assistant's actions use it. Both call these functions,
// so both follow one set of rules. Works in Node too, for tests.
//
// Times in results are UTC text to the minute, such as 2027-01-14T21:35Z.
// homeCoverage, coveragePct, reachPct, depthPct and cloudPct are percentages, 0 to 100.
// A refusal is { ok: false, reason, field } and changes nothing.
import { cloudCover } from "../weather.js";
import { MINUTE_MS, parseUtc, subsolarPoint } from "../sky/index.js";
import { askDome } from "./ask.js";
import { holdAtDome } from "./hold.js";
import { toCalendar } from "./calendar.js";
import { loadData, loadPartners, loadPlanets } from "./data.js";
import { partnerQuestionFor } from "./question.js";
import { describeDetail, eventFromId, findTransits } from "./search.js";
import { askSky, skyChecks } from "./second-look.js";
import { clip, fromText, gapsIn, toText } from "./segments.js";
import { stitch } from "./stitch.js";
import { store } from "./store.js";

const TRACK_STEP_MS = 5 * MINUTE_MS;
const MAX_REMEMBERED = 200;

let data = null;
let loading = null;
let fetchImpl = null;
const handovers = new Map();
const homeClouds = new Map();

/**
 * Load the planets, partners, places and the saved home and plan. Safe to call many times.
 * Tests may pass their own `planets`, `partners`, `places` or `fetchImpl` on the first call.
 */
export function ready(given = {}) {
  loading ??= (async () => {
    const [planets, partners, places] = await Promise.all([
      given.planets ?? loadPlanets(), given.partners ?? loadPartners(), given.places ?? loadData("places.json"),
    ]);
    data = { planets, partners, places };
    // Node tests stay offline unless they bring their own fetch.
    fetchImpl = given.fetchImpl ?? (typeof window === "undefined" ? null : (...args) => fetch(...args));
    store.restore();
  })();
  loading.catch(() => { loading = null; });
  return loading;
}

function loaded() {
  if (!data) throw new Error("Call ready() and wait for it first.");
  return data;
}

export const getPlaces = () => loaded().places;
export const getPartners = () => loaded().partners;

const refuse = (reason, field) => ({ ok: false, reason, field });
const between = (value, low, high) => Number.isFinite(value) && value >= low && value <= high;

function isTimeZone(name) {
  try { return typeof name === "string" && Boolean(new Intl.DateTimeFormat("en", { timeZone: name })); } catch { return false; }
}

/** Set the home telescope. It stays in this browser. */
export function setHome({ label, latDeg, lonDeg, minAltDeg = 30, maxSunAltDeg = -12, timeZone } = {}) {
  const name = typeof label === "string" ? label.trim() : "";
  if (!name || name.length > 60) return refuse("Give your place a name of up to 60 letters.", "label");
  if (!between(latDeg, -90, 90)) return refuse("Latitude must be from -90 to 90 degrees.", "latDeg");
  if (!between(lonDeg, -180, 180)) return refuse("Longitude must be from -180 to 180 degrees, east positive.", "lonDeg");
  if (!between(minAltDeg, 0, 80)) return refuse("The lowest altitude must be from 0 to 80 degrees.", "minAltDeg");
  if (!between(maxSunAltDeg, -18, -6)) return refuse("The Sun limit must be from -18 to -6 degrees.", "maxSunAltDeg");
  const home = { label: name, latDeg, lonDeg, minAltDeg, maxSunAltDeg, ...(isTimeZone(timeZone) ? { timeZone } : {}) };
  homeClouds.clear();
  store.dispatch("home/set", { home });
  return { ok: true };
}

/** Search without changing the page. The assistant's read action uses this. */
export function lookUp(options) {
  const { planets, partners } = loaded();
  const { reason, field, options: _, ...found } = findTransits(planets, store.getState().home, { ...options, partners });
  return reason ? refuse(reason, field) : { ok: true, ...found };
}

/** Search and show the results on the page. */
export function search(options) {
  store.dispatch("search/run", { status: "running", options, total: 0, transits: [], note: "" });
  try {
    const found = lookUp(options);
    store.dispatch("search/run", found.ok
      ? { status: "done", total: found.total, transits: found.transits, note: found.note }
      : { status: "error", note: found.reason });
    return found;
  } catch (error) {
    store.dispatch("search/run", { status: "error", note: "The search stopped with an error." });
    throw error;
  }
}

const eventOf = (transitId) => eventFromId(loaded().planets, transitId);
const noTransit = () => refuse("There is no transit with that id. Search again and use an id from the results.", "transitId");

/** Everything about one transit, seen from home. */
export function getTransit(transitId) {
  const event = eventOf(transitId);
  return event ? describeDetail(event, store.getState().home) : noTransit();
}

/** Show one transit on the page. Earlier answers and the earlier draft handover are cleared. */
export function selectTransit(transitId) {
  const transit = getTransit(transitId);
  if (transit.ok === false) return transit;
  store.dispatch("transit/select", { transit });
  homeCloud(transitId).then(() => {
    if (store.getState().handover) stitchSelected();
  });
  return { ok: true, transit };
}

/**
 * Cloud cover at home during its part of a transit. The place is rounded to 0.1 degree
 * before it leaves the browser. Never throws.
 */
export async function homeCloud(transitId) {
  if (homeClouds.has(transitId)) return homeClouds.get(transitId);
  const { home } = store.getState();
  const transit = getTransit(transitId);
  const unknown = { pct: null, source: null, reason: "Cloud at home is unknown." };
  if (!fetchImpl || !transit.homeSegments?.length) return unknown;
  const cover = await cloudCover({
    latDeg: home.latDeg, lonDeg: home.lonDeg, fetchImpl,
    startMs: parseUtc(transit.homeSegments[0].start), endMs: parseUtc(transit.homeSegments.at(-1).end),
  });
  if (cover.pct !== null && store.getState().home === home) homeClouds.set(transitId, cover);
  return cover;
}

/** The question for a partner, as { text, args }. It never says who or where the visitor is. */
export function partnerQuestion(transitId) {
  const transit = getTransit(transitId);
  return transit.ok === false ? transit : partnerQuestionFor(transit);
}

/**
 * Take out of a dome's answer what the visitor already holds there for another star. The
 * dome keeps holds in the browser, and browsers hide them from a page that asks from another
 * site, so the dome's own answer cannot know. Returns { answer, notes }.
 */
function withoutHolds(transitId, answer) {
  const star = eventOf(transitId)?.planet.star;
  const taken = Object.entries(store.getState().holds).filter(([key, hold]) => {
    const [heldFor, observer] = key.split(" ");
    return hold.status === "held" && observer === answer.partnerId && eventOf(heldFor)?.planet.star !== star;
  }).map(([, hold]) => ({ ...fromText([hold])[0], hold }));
  const offered = fromText(answer.segments ?? []);
  const inTheWay = taken.filter((t) => offered.some((s) => t.startMs < s.endMs && t.endMs > s.startMs));
  if (!inTheWay.length || offered.some((s) => !(s.endMs > s.startMs))) return { answer, notes: [] };
  const segments = toText(offered.flatMap((s) => gapsIn(s, clip(s, inTheWay))));
  const notes = inTheWay.map(({ hold }) => `You already hold ${hold.start.slice(11, 16)} to ${hold.end.slice(11, 16)} UTC there for another star, as ${hold.reference}`);
  return { answer: { ...answer, segments, ...(answer.canHelp === undefined ? {} : { canHelp: segments.length > 0 }), reasons: [...(answer.reasons ?? []), ...notes] }, notes };
}

/**
 * Ask one partner about the selected transit, after `consent({ partnerId, label, origin, text })`
 * resolves true. The page's asks, and the handover once it answers, are updated here.
 */
export async function askPartner(partnerId, { consent, signal } = {}) {
  const partner = loaded().partners.find((p) => p.id === partnerId);
  const { selected } = store.getState();
  if (!partner || !selected) {
    return {
      partnerId, status: "failed", canHelp: false, segments: [], reasons: [], cloudPct: null, weatherSource: null,
      reason: partner ? "Choose a transit first." : "That partner is not in the directory.",
    };
  }
  const { transitId } = selected;
  store.dispatch("ask/start", { partnerId, transitId });
  const reply = await askDome(partner, partnerQuestion(transitId), {
    signal, onConsent: consent,
    onAsking: () => store.dispatch("ask/consent", { partnerId, transitId }),
  });
  // The visitor stopped this question and chose a transit again, so its row starts afresh.
  if (signal?.aborted && !store.getState().asks[partnerId]) return reply;
  const { answer } = withoutHolds(transitId, reply);
  const type = { answered: "ask/answer", declined: "ask/declined", failed: "ask/failed" }[answer.status];
  store.dispatch(type, { partnerId, transitId, answer });
  if (answer.status === "answered" && store.getState().selected?.transitId === transitId) stitchSelected();
  return answer;
}

/**
 * Ask a dome to hold its leg of a handover, in a window of its own where the visitor decides.
 * Call it straight from the visitor's press. The page shows the result next to the leg.
 */
export async function holdLeg({ transitId, leg }, options) {
  const partner = loaded().partners.find((p) => p.id === leg.observer);
  const question = partnerQuestion(transitId);
  if (!partner || question.ok === false) return refuse("There is no such leg to hold.", "leg");
  const { raDeg, decDeg, vmag, depthPct } = question.args;
  const key = holdKey(transitId, leg);
  store.dispatch("hold/set", { key, hold: { status: "waiting", reference: null, reason: null } });
  const hold = await holdAtDome(partner, { raDeg, decDeg, vmag, depthPct, start: leg.start, end: leg.end }, options);
  store.dispatch("hold/set", { key, hold });
  return hold;
}

/** Where the state keeps the hold for one leg. */
export const holdKey = (transitId, leg) => [transitId, leg.observer, leg.start, leg.end].join(" ");

/** Join every answer so far for the selected transit, and show the result. */
function stitchSelected() {
  const { selected, asks } = store.getState();
  const answers = Object.values(asks).filter((a) => a.status === "answered").map((a) => a.answer);
  store.dispatch("handover/ready", { handover: stitchFor(selected.transitId, answers) });
}

/** Check and join partners' answers. The result is remembered, so usePlan can take it by id. */
export function stitchFor(transitId, answers) {
  const transit = getTransit(transitId);
  if (transit.ok === false) return transit;
  const checked = answers.map((a) => withoutHolds(transitId, a));
  const notes = checked.flatMap((c) => c.notes);
  const handover = stitch(transit, transit.homeSegments, checked.map((c) => c.answer), loaded().partners, { homeCloudPct: homeClouds.get(transitId)?.pct ?? null });
  if (notes.length) handover.notes = notes;
  handovers.delete(handover.handoverId);
  handovers.set(handover.handoverId, { transit, handover });
  if (handovers.size > MAX_REMEMBERED) handovers.delete(handovers.keys().next().value);
  return handover;
}

/** The handover that was joined last, by the page or in the chat, or null. A later message in the chat may mean this one. */
export function lastHandover() {
  const { transit, handover } = [...handovers.values()].at(-1) ?? {};
  return handover ? { handoverId: handover.handoverId, transitId: transit.transitId, planet: transit.planet, coveragePct: handover.coveragePct } : null;
}

/**
 * Say whether a plan could be used, without using it. The confirmation dialog calls this first.
 * The handoverId is enough. A transitId, when given, must belong to it.
 */
export function checkPlan({ transitId, handoverId } = {}) {
  if (transitId !== undefined && !eventOf(transitId)) return noTransit();
  const kept = handovers.get(handoverId);
  if (!kept) return refuse("There is no handover with that id on this page. Ask the partners again.", "handoverId");
  if (transitId !== undefined && kept.transit.transitId !== transitId) return refuse("That handover is for another transit.", "handoverId");
  // Home may have moved since the handover was made.
  if (JSON.stringify(getTransit(kept.transit.transitId).homeSegments) !== JSON.stringify(kept.transit.homeSegments)) {
    return refuse("Your place has changed since that handover was made. Ask the partners again.", "handoverId");
  }
  if (kept.handover.verdict === "no_help") return refuse("No partner adds anything to that transit, so there is no handover to use.", "handoverId");
  return { ok: true, ...kept };
}

/** What to ask Holovessel about a handover on this page, or a refusal. See second-look.js. */
export function checksOf(handoverId) {
  const { plan } = store.getState();
  const handover = handovers.get(handoverId)?.handover ?? (plan?.handover.handoverId === handoverId ? plan.handover : null);
  const checks = handover ? skyChecks(handover, loaded().partners) : [];
  if (!handover) return refuse("There is no handover with that id on this page. Ask the partners again.", "handoverId");
  return checks.length ? { ok: true, checks } : refuse("No dome observes in that handover, so there is nothing to check.", "handoverId");
}

/** Ask Holovessel about a handover. Call it only after the visitor agreed to the questions. */
export async function secondOpinion(handoverId, options) {
  const { ok, checks, ...refusal } = checksOf(handoverId);
  return ok ? { ok, results: await askSky(checks, options) } : { ok, ...refusal };
}

/** Put a handover on the page as the plan. */
export function usePlan(choice) {
  const { ok, transit, handover, ...refusal } = checkPlan(choice);
  if (!ok) return { ok, ...refusal };
  // The plan keeps the place it was made for, because home may change later.
  const { label, lonDeg, timeZone } = store.getState().home;
  const plan = { transit, handover, home: { label, lonDeg, ...(timeZone ? { timeZone } : {}) }, createdAt: new Date().toISOString() };
  store.dispatch("plan/use", { plan });
  return { ok: true, plan };
}

export function clearPlan() {
  store.dispatch("plan/clear");
  return { ok: true };
}

/** The label of "home" or of a partner id. */
export function observerLabel(id, home = store.getState().home) {
  if (id === "home") return home.label;
  const partner = loaded().partners.find((p) => p.id === id);
  return partner ? `${partner.label}${partner.demo && !/demo/i.test(partner.label) ? " (demo)" : ""}` : id;
}

/** A plan as the text of a calendar file. */
export const planIcs = (plan) => toCalendar(plan, (id) => observerLabel(id, plan.home));

/** Where the Sun is overhead through a transit's window, for drawing the night side. */
export function nightTrack(transitId) {
  const event = eventOf(transitId);
  if (!event) return [];
  const track = [];
  for (let ms = event.startMs; ms < event.endMs; ms += TRACK_STEP_MS) track.push({ ms, ...subsolarPoint(ms) });
  track.push({ ms: event.endMs, ...subsolarPoint(event.endMs) });
  return track;
}
