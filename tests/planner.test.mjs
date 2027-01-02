// stitch() with places whose sky is worked out by hand, then the planner's public functions
// (src/planner/api.js) on the bundled planet list.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import * as api from "../src/planner/api.js";
import { eventFromId, segmentsFrom } from "../src/planner/search.js";
import { toText } from "../src/planner/segments.js";
import { stitch } from "../src/planner/stitch.js";
import { store } from "../src/planner/store.js";
import { nextDates, tonight } from "../src/planner/labels.js";

// Searches that include now leave out what is over, so these tests keep one date.
Date.now = () => Date.parse("2027-01-12T00:00Z");

// In mid-January the Sun's declination is about -21 deg. At the North Pole the Sun's altitude
// equals its declination (-21: below the -12 limit all day) and a star's altitude equals its
// own declination, so a star at +60 is always observable. At the South Pole it never is.
const site = (id, latDeg) => ({ id, label: id, latDeg, lonDeg: 0, minAltDeg: 30, maxSunAltDeg: -12 });
const DIRECTORY = [site("north_a", 90), site("north_b", 90), site("south", -90)];
const at = (hhmm, day = "14") => `2027-01-${day}T${hhmm}Z`;
const END = at("00:00", "15");
const TRANSIT = { transitId: "test-b@1", ra: 100, dec: 60, window: { start: at("20:00"), end: END } }; // 240 minutes
const home = (start, end) => [{ start, end }];
const says = (partnerId, start, end) => ({ partnerId, segments: [{ start, end }] });
const run = (homeSegments, answers) => stitch(TRANSIT, homeSegments, answers, DIRECTORY);

test("home and one partner cover the whole window", () => {
  const h = run(home(at("20:00"), at("22:00")), [says("north_a", at("21:30"), END)]);
  assert.equal(h.verdict, "complete");
  assert.equal(h.coveragePct, 100);
  assert.deepEqual(h.gaps, []);
  assert.deepEqual(h.legs.map((l) => l.observer), ["home", "north_a"]);
  assert.equal(h.transitId, "test-b@1");
  assert.ok(h.handoverId);
  assert.equal(h.checks.length, 1);
  assert.equal(h.checks[0].agrees, true);
});

test("the same two telescopes can hand over twice, and the short handover is not hidden", () => {
  const h = run([{ start: at("20:00"), end: at("21:30") }, { start: at("22:55"), end: END }], [says("north_a", at("21:00"), at("23:00"))]);
  assert.equal(h.verdict, "complete");
  assert.deepEqual(h.overlaps.map((o) => [o.from, o.to, o.minutes, o.enough]), [["home", "north_a", 30, true], ["north_a", "home", 5, false]]);
});

test("a gap is reported and the verdict is partial", () => {
  const h = run(home(at("20:00"), at("21:00")), [says("north_a", at("22:00"), END)]);
  assert.equal(h.verdict, "partial");
  assert.equal(h.coveragePct, 75); // 180 of 240 minutes
  assert.deepEqual(h.gaps, [{ start: at("21:00"), end: at("22:00") }]);
});

test("an overlap of exactly 20 minutes is enough, 19 is flagged", () => {
  const twenty = run(home(at("20:00"), at("22:00")), [says("north_a", at("21:40"), END)]);
  assert.equal(twenty.overlaps.length, 1);
  assert.equal(twenty.overlaps[0].minutes, 20);
  assert.equal(twenty.overlaps[0].enough, true);
  const nineteen = run(home(at("20:00"), at("22:00")), [says("north_a", at("21:41"), END)]);
  assert.equal(nineteen.overlaps[0].minutes, 19);
  assert.equal(nineteen.overlaps[0].enough, false);
  assert.equal(nineteen.coveragePct, 100, "a short overlap is flagged, not hidden");
});

test("a false partner claim is left out of the coverage and flagged", () => {
  const h = run(home(at("20:00"), at("22:00")), [says("south", at("21:30"), END)]);
  const check = h.checks.find((c) => c.partnerId === "south");
  assert.equal(check.agrees, false);
  assert.ok(check.note);
  assert.ok(!h.legs.some((l) => l.observer === "south"));
  assert.equal(h.coveragePct, 50);
  assert.equal(h.verdict, "no_help");
});

test("a claim from a place that is not in the directory is not counted", () => {
  const h = run(home(at("20:00"), at("22:00")), [says("stranger", at("20:00"), END)]);
  assert.equal(h.coveragePct, 50);
  assert.equal(h.checks[0].agrees, false);
});

test("no answers: only the home leg, no help", () => {
  const h = run(home(at("20:00"), at("22:00")), []);
  assert.equal(h.verdict, "no_help");
  assert.equal(h.coveragePct, 50);
  assert.deepEqual(h.checks, []);
  assert.deepEqual(h.gaps, [{ start: at("22:00"), end: END }]);
});

test("declined and failed partners add nothing", () => {
  const h = run(home(at("20:00"), at("22:00")), [
    { partnerId: "north_a", status: "declined", segments: [{ start: at("21:30"), end: END }] },
    { partnerId: "north_b", status: "failed", segments: [] },
  ]);
  assert.equal(h.coveragePct, 50);
  assert.deepEqual(h.legs.map((l) => l.observer), ["home"]);
  assert.equal(h.verdict, "no_help");
});

// ---- the planner's public functions ----

const PARTNERS = [
  ["tenerife_dome", "Tenerife Dome", 28.3, -16.5], ["nsw_dome", "New South Wales Dome", -31.3, 149.1], ["atacama_dome", "Atacama Dome", -24.6, -70.4],
].map(([id, label, latDeg, lonDeg]) => ({ id, label, demo: true, origin: `http://${id}.test`, url: `http://${id}.test/${id}`, latDeg, lonDeg, minAltDeg: 30, maxSunAltDeg: -12 }));
const { planets } = JSON.parse(await readFile(new URL("../src/data/planets.json", import.meta.url), "utf8"));
await api.ready({ partners: PARTNERS, places: [] }); // no fetchImpl: offline
/** What a partner's sky allows for a transit, as its answer would say it. */
const skyOf = (transitId, partner) => toText(segmentsFrom(partner, eventFromId(planets, transitId)));
const ASK = { fromDate: "2027-01-14", nights: 7, show: "all" };
const found = (options) => {
  const result = api.search({ ...ASK, ...options });
  assert.equal(result.ok, true, JSON.stringify(result));
  return result;
};

test("search filters: all, need_partner, complete", () => {
  const all = found({});
  const partner = found({ show: "need_partner" });
  const complete = found({ show: "complete" });
  assert.ok(partner.total > 0 && complete.total > 0);
  assert.equal(all.total, partner.total + complete.total);
  for (const list of [all, partner, complete]) assert.equal(list.transits.length, Math.min(12, list.total));
  for (const t of partner.transits) assert.ok(t.homeCoverage > 0 && t.homeCoverage < 100 && t.whyPartial, JSON.stringify(t));
  for (const t of complete.transits) {
    assert.equal(t.homeCoverage, 100);
    assert.deepEqual(t.homeSegments, [t.window]);
  }
  for (const t of all.transits) {
    for (const key of ["transitId", "planet", "star", "vmag", "depthPct", "window", "homeCoverage", "homeSegments", "timingUncertaintyMin", "whyPartial"]) {
      assert.ok(key in t, `${key} missing`);
    }
    assert.match(t.window.start, /^\d{4}-\d\d-\d\dT\d\d:\d\dZ$/);
  }
});

test("search honours maxVmag and minDepthPct, and says why nothing was found", () => {
  for (const t of found({ maxVmag: 11, minDepthPct: 1 }).transits) assert.ok(t.vmag <= 11 && t.depthPct >= 1, JSON.stringify(t));
  const none = found({ maxVmag: 1 });
  assert.equal(none.total, 0);
  assert.match(none.note, /bright/i);
});

test("transitId round trip", () => {
  for (const t of found({}).transits) {
    assert.match(t.transitId, /^[a-z0-9-]+@-?\d+$/);
    const detail = api.getTransit(t.transitId);
    assert.equal(detail.transitId, t.transitId);
    assert.equal(detail.planet, t.planet);
    assert.deepEqual(detail.window, t.window);
    assert.deepEqual(detail.homeSegments, t.homeSegments);
    for (const key of ["ra", "dec", "ingress", "mid", "egress", "gaps", "moon", "reference"]) assert.ok(key in detail, `${key} missing`);
    // Window: 60 minutes each side of the transit (whole-minute rounding aside).
    assert.ok(Math.abs(Date.parse(detail.ingress) - Date.parse(detail.window.start) - 3_600_000) <= 60_000);
    assert.ok(Math.abs(Date.parse(detail.window.end) - Date.parse(detail.egress) - 3_600_000) <= 60_000);
  }
});

test("tonight follows the Sun at home, not the browser or UTC", () => {
  const now = Date.parse("2027-01-12T02:00Z");
  assert.equal(tonight(-118, now), "2027-01-11"); // about 18:00 in Los Angeles
  assert.equal(tonight(149, now), "2027-01-12"); // about noon in New South Wales
  assert.equal(tonight(79, Date.parse("2027-01-11T21:00Z")), "2027-01-11"); // after midnight in Ladakh, same night
  assert.deepEqual(nextDates(2, -118, now), ["2027-01-11 Mon", "2027-01-12 Tue"]);
});

test("a search that includes now leaves out transits that are over, and a past one does not", () => {
  const real = Date.now;
  try {
    Date.now = () => Date.parse("2027-01-17T00:00Z");
    const now = found({}).transits;
    assert.ok(now.length > 0 && now.every((t) => Date.parse(t.window.end) > Date.now()));
    const total = found({}).total;
    Date.now = () => Date.parse("2027-03-01T00:00Z");
    assert.ok(found({}).total > total);
  } finally { Date.now = real; }
});

test("a time held for another star is taken out of that dome's next answer", () => {
  api.setHome({ label: "Test", latDeg: 32.78, lonDeg: 78.96 });
  const offers = found({ nights: 14, show: "need_partner" }).transits.flatMap((t) => {
    const handover = api.stitchFor(t.transitId, PARTNERS.map((p) => ({ partnerId: p.id, segments: skyOf(t.transitId, p) })));
    return handover.legs.filter((l) => l.observer !== "home").map((leg) => ({ t, leg }));
  });
  const { t, leg } = offers[0];
  const other = found({ nights: 14 }).transits.find((x) => x.star !== t.star);
  const answers = [{ partnerId: leg.observer, segments: [{ start: leg.start, end: leg.end }] }];
  const before = api.stitchFor(t.transitId, answers);
  const hold = { status: "held", reference: "TD-TEST2", reason: null, start: leg.start, end: leg.end };
  store.dispatch("hold/set", { key: api.holdKey(t.transitId, leg), hold });
  assert.deepEqual(api.stitchFor(t.transitId, answers).legs, before.legs, "a hold for the same star is not in the way");
  store.dispatch("hold/set", { key: [other.transitId, leg.observer, leg.start, leg.end].join(" "), hold });
  const after = api.stitchFor(t.transitId, answers);
  assert.ok(after.legs.every((l) => l.observer === "home"));
  assert.match(after.notes.join(), /already hold .* TD-TEST2/);
});

test("a plan keeps the place it was made for", () => {
  api.setHome({ label: "First Place", latDeg: 32.78, lonDeg: 78.96, timeZone: "Asia/Kolkata" });
  for (const t of found({ nights: 14, show: "need_partner" }).transits) {
    const { handoverId, verdict } = api.stitchFor(t.transitId, PARTNERS.map((p) => ({ partnerId: p.id, segments: skyOf(t.transitId, p) })));
    if (verdict === "no_help") continue;
    const { plan } = api.usePlan({ transitId: t.transitId, handoverId });
    api.setHome({ label: "Second Place", latDeg: 37, lonDeg: 127 });
    assert.match(api.planIcs(plan), /First Place/);
    assert.doesNotMatch(api.planIcs(plan), /Second Place/);
    api.clearPlan();
    return;
  }
  assert.fail("no plan to test");
});

test("limits and refusals say which field, and change nothing", () => {
  const before = store.getState().home;
  for (const [field, options] of [
    ["nights", { nights: 0 }], ["nights", { nights: 15 }], ["nights", { nights: 1.5 }],
    ["fromDate", { fromDate: "2027-02-30" }], ["fromDate", { fromDate: "tomorrow" }],
    ["show", { show: "best" }], ["maxVmag", { maxVmag: "bright" }], ["minDepthPct", { minDepthPct: -1 }],
  ]) {
    const result = api.search({ ...ASK, ...options });
    assert.equal(result.ok, false, JSON.stringify(options));
    assert.equal(result.field, field, JSON.stringify(options));
    assert.ok(result.reason);
  }
  assert.equal(api.setHome({ label: "x", latDeg: 91, lonDeg: 0, minAltDeg: 30, maxSunAltDeg: -12 }).field, "latDeg");
  assert.equal(api.setHome({ label: "x", latDeg: 0, lonDeg: 181, minAltDeg: 30, maxSunAltDeg: -12 }).field, "lonDeg");
  assert.equal(store.getState().home, before);
  for (const id of ["", "nobody@1", "wasp-43-b", "../x@1", "kepler-1654-b@999999", "wasp-43-b@-999999"]) assert.equal(api.getTransit(id).ok, false, id);
  const refused = api.usePlan({ transitId: found({}).transits[0].transitId, handoverId: "h-none" });
  assert.equal(refused.ok, false);
  assert.equal(refused.field, "handoverId");
  assert.equal(store.getState().plan, null);
});

const SECRET = { label: "Qzx Backyard Shed", latDeg: -7.7777, lonDeg: 137.7777, minAltDeg: 30, maxSunAltDeg: -12 };
const LEAKS = ["Qzx Backyard", "7.7777", "137.7777", "latDeg", "lonDeg"]; // the label, the numbers, and the field names
const noLeak = (value, what) => {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  for (const leak of LEAKS) assert.ok(!text.includes(leak), `${what} contains ${leak}: ${text.slice(0, 200)}`);
};

test("the partner question is under 140 characters for every planet and never says who or where", () => {
  assert.equal(api.setHome(SECRET).ok, true);
  const long = [];
  for (const planet of planets) {
    const id = `${planet.slug}@${Math.round((2461420 - planet.midBjdTdb) / planet.periodD)}`; // JD 2461420 is mid-January 2027
    const question = api.partnerQuestion(id);
    assert.equal(typeof question.text, "string", `${id}: ${JSON.stringify(question)}`);
    if (question.text.length >= 140) long.push(`${question.text.length} ${question.text}`);
    noLeak(question, id);
    assert.deepEqual(Object.keys(question.args).sort(), ["decDeg", "depthPct", "end", "raDeg", "start", "vmag"]);
  }
  assert.ok(planets.length > 50);
  assert.deepEqual(long, []);
});

test("no site action returns the home position, or a name the visitor typed", async () => {
  const { ActionRegistry } = await import("../vendor/agentic-web/skills/agentify-website/runtime/actions.js");
  const { registerActions } = await import("../src/site-actions.js");
  const registry = new ActionRegistry();
  await registerActions({ register: registry.register.bind(registry, { base: "http://127.0.0.1:8401", network: "still_dark" }) });
  const call = async (name, args = {}) => {
    const entry = [...registry.entries.values()].find((e) => e.name === name);
    assert.ok(entry, `no action ${name}`);
    return JSON.parse(JSON.stringify(await entry.execute(args)));
  };
  assert.deepEqual([...registry.entries.values()].map((e) => [e.name, e.effect]), [
    ["get_night_state", "read"], ["find_transits", "read"], ["get_transit", "read"], ["stitch_handover", "read"], ["second_opinion", "irreversible"], ["use_plan", "irreversible"],
  ]);
  api.setHome(SECRET);

  const state = await call("get_night_state");
  assert.deepEqual(Object.keys(state.home).sort(), ["label", "minAltDeg"]);
  noLeak(state, "get_night_state");
  for (const key of ["today", "limits", "partners", "plan"]) assert.ok(key in state, key);

  const list = await call("find_transits", { ...ASK, show: "need_partner" });
  noLeak(list, "find_transits");
  let used = null;
  for (const t of list.transits) {
    const detail = await call("get_transit", { transitId: t.transitId });
    noLeak(detail, "get_transit");
    const answers = PARTNERS.map((p) => ({ partnerId: p.id, segments: [detail.window] }));
    const handover = await call("stitch_handover", { transitId: t.transitId, answers });
    noLeak(handover, "stitch_handover");
    noLeak(api.checksOf(handover.handoverId), "the questions for Holovessel");
    if (!used && handover.verdict !== "no_help") used = { transitId: t.transitId, handoverId: handover.handoverId };
  }
  assert.ok(used, "no transit in the list could be helped by any partner");
  const plan = await call("use_plan", { handoverId: used.handoverId });
  assert.equal(plan.ok, true, JSON.stringify(plan));
  noLeak(plan, "use_plan");
  const after = await call("get_night_state");
  assert.ok(after.lastHandover.handoverId && after.lastHandover.transitId, "a later message can find the last handover");
  noLeak(after.lastHandover, "lastHandover");
  noLeak({ ...after, home: null }, "get_night_state with a plan");
});

test("the planner's bridge shares only reads, and they know nothing of the visitor", async () => {
  const { ActionRegistry } = await import("../vendor/agentic-web/skills/agentify-website/runtime/actions.js");
  const source = await readFile(new URL("../src/network/bridge/bridge-actions.js", import.meta.url), "utf8");
  // The build moves this file up beside planner/, so point its imports there.
  const moved = source.replaceAll('"../planner/', `"${new URL("../src/planner/", import.meta.url).href}`);
  const { registerActions } = await import(`data:text/javascript,${encodeURIComponent(moved)}`);
  const registry = new ActionRegistry();
  await registerActions({ register: registry.register.bind(registry, { base: "http://127.0.0.1:8401", network: "still_dark" }) });
  const entries = [...registry.entries.values()];
  assert.deepEqual(entries.map((e) => e.name).sort(), ["find_transits", "get_night_state", "get_transit", "stitch_handover"]);
  const state = await entries.find((e) => e.name === "get_night_state").execute({});
  assert.deepEqual(Object.keys(state).sort(), ["limits", "nextDates", "partners", "today"]);
  assert.equal(state.today, "2027-01-11 Mon"); // midnight UTC still belongs to the evening before
  for (const entry of entries) {
    assert.equal(entry.effect, "read", entry.name);
    assert.deepEqual(entry.callerOrigins, ["*"]);
  }
});
