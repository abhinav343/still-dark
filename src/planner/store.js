// The page's one state object. Page buttons and the agents' actions both change it through
// dispatch, so the page always shows what was done. Treat getState() as read-only.
import { parseUtc } from "../sky/index.js";

export const EXAMPLE_HOME = Object.freeze({
  label: "Ladakh, India (example)", latDeg: 32.78, lonDeg: 78.96, minAltDeg: 30, maxSunAltDeg: -12, timeZone: "Asia/Kolkata",
});
const HOME_KEY = "still-dark.home";
const PLAN_KEY = "still-dark.plan";
const HOLDS_KEY = "still-dark.holds";

const noSearch = () => ({ status: "idle", options: null, total: 0, transits: [], note: "" });
const noTransit = () => ({ selected: null, asks: {}, handover: null });

let state = { home: EXAMPLE_HOME, search: noSearch(), ...noTransit(), plan: null, holds: {} };
const listeners = new Set();

/** Change the entry of one partner, unless the visitor has moved on to another transit. */
const ask = (old, { partnerId, transitId }, entry) => (transitId !== old.selected?.transitId ? old
  : { ...old, asks: { ...old.asks, [partnerId]: { answer: null, reason: null, ...entry } } });

const CHANGES = {
  "home/set": (old, { home }) => ({ ...old, home, search: noSearch(), ...noTransit() }),
  "search/run": (old, search) => ({ ...old, search: { ...old.search, ...search } }),
  "transit/select": (old, { transit }) => ({ ...old, ...noTransit(), selected: transit }),
  "ask/start": (old, p) => ask(old, p, { status: "consent" }),
  "ask/consent": (old, p) => ask(old, p, { status: "asking" }),
  "ask/answer": (old, p) => ask(old, p, { status: "answered", answer: p.answer }),
  "ask/declined": (old, p) => ask(old, p, { status: "declined", answer: p.answer, reason: p.answer.reason }),
  "ask/failed": (old, p) => ask(old, p, { status: "failed", answer: p.answer, reason: p.answer.reason }),
  "handover/ready": (old, { handover }) => (handover.transitId !== old.selected?.transitId ? old : { ...old, handover }),
  "plan/use": (old, { plan }) => ({ ...old, plan }),
  "hold/set": (old, { key, hold }) => ({ ...old, holds: { ...old.holds, [key]: hold } }),
  "plan/clear": (old) => ({ ...old, plan: null }),
};

/** The browser's storage, or null in Node, in private mode and where storage is blocked. */
function storage() {
  try { return globalThis.window?.localStorage ?? null; } catch { return null; }
}

function save(key, value) {
  try {
    if (value) storage()?.setItem(key, JSON.stringify(value)); else storage()?.removeItem(key);
  } catch { /* Storage is full or blocked. The page still works until it is closed. */ }
}

function load(key, isValid) {
  try {
    const value = JSON.parse(storage()?.getItem(key) ?? "null");
    return value && isValid(value) ? value : null;
  } catch { return null; }
}

const isNumberIn = (value, low, high) => Number.isFinite(value) && value >= low && value <= high;
export const isHome = (h) => typeof h.label === "string" && isNumberIn(h.latDeg, -90, 90) && isNumberIn(h.lonDeg, -180, 180)
  && isNumberIn(h.minAltDeg, 0, 85) && isNumberIn(h.maxSunAltDeg, -30, 0);

const areSpans = (list) => Array.isArray(list) && list.every((s) => parseUtc(s?.end) > parseUtc(s?.start));
const isPlan = ({ transit, handover, home, createdAt }) => typeof home?.label === "string" && Number.isFinite(home.lonDeg) && typeof transit?.transitId === "string" && typeof transit.planet === "string"
  && areSpans([transit.window]) && areSpans(transit.homeSegments) && Number.isFinite(parseUtc(transit.mid))
  && handover?.transitId === transit.transitId && areSpans(handover.legs) && areSpans(handover.gaps)
  && Array.isArray(handover.overlaps) && Array.isArray(handover.checks) && Number.isFinite(Date.parse(createdAt));

const areHolds = (h) => typeof h === "object" && Object.values(h).every((x) => x?.status === "held" && typeof x.reference === "string");

export const store = {
  getState: () => state,

  subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },

  dispatch(type, payload = {}) {
    if (!Object.hasOwn(CHANGES, type)) throw new Error(`Unknown page event: ${type}`);
    const old = state;
    state = CHANGES[type](old, payload);
    if (state.home !== old.home) save(HOME_KEY, state.home);
    if (state.plan !== old.plan) save(PLAN_KEY, state.plan);
    if (state.holds !== old.holds) save(HOLDS_KEY, Object.fromEntries(Object.entries(state.holds).filter(([, h]) => h.status === "held")));
    // One failing listener must not stop the others or the caller.
    for (const fn of listeners) try { fn(state, type); } catch (error) { console.error(error); }
  },

  /** Read back the home, plan and hold references this browser kept. Anything damaged is ignored. */
  restore() {
    const home = load(HOME_KEY, isHome);
    const plan = load(PLAN_KEY, isPlan);
    if (home) state = { ...state, home };
    const holds = load(HOLDS_KEY, areHolds);
    if (plan) state = { ...state, plan };
    if (holds) state = { ...state, holds };
  },
};
