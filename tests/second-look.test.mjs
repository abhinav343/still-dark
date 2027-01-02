// The second opinion from Holovessel: what is asked, how the answer is read, and the chat's way to it.
import assert from "node:assert/strict";
import test from "node:test";
import { HOLOVESSEL, askSky, compareSky, skyChecks, skyQuestion } from "../src/planner/second-look.js";
import { eventFromId, segmentsFrom } from "../src/planner/search.js";
import { toText } from "../src/planner/segments.js";
import { parseUtc, sunAltitude } from "../src/sky/index.js";
import { ROOT, readJson } from "./helpers/build.mjs";
import { HOME, api, holovessel, openPage, requestsTo, store } from "./helpers/harness.mjs";

const DOME = { id: "tenerife_dome", label: "Tenerife Dome", latDeg: 28.3, lonDeg: -16.5, maxSunAltDeg: -12 };
const leg = (observer, start, end) => ({ observer, start, end });
const [check] = skyChecks({ legs: [leg("home", "2027-01-09T00:35Z", "2027-01-09T03:09Z"), leg(DOME.id, "2027-01-09T02:00Z", "2027-01-09T06:30Z")] }, [DOME]);
const sky = (altitude, moon = { altitude: 8.34, illuminated: 4 }) => ({ ok: true, sun: { altitude }, moon });

test("each dome is asked about its brightest moment, and home never is", () => {
  assert.deepEqual(check.ask, { time: "2027-01-09T06:30Z", latitude: 28.3, longitude: -16.5 });
  assert.equal(check.sunDeg, Number(sunAltitude(parseUtc("2027-01-09T06:30Z"), 28.3, -16.5).toFixed(1)));
  const evening = skyChecks({ legs: [leg(DOME.id, "2027-01-09T19:40Z", "2027-01-10T01:00Z")] }, [DOME]);
  assert.equal(evening[0].ask.time, "2027-01-09T19:40Z");
  assert.deepEqual(skyChecks({ legs: [leg("home", "2027-01-09T00:35Z", "2027-01-09T03:09Z")] }, [DOME]), []);
  assert.equal(skyQuestion(check), "How high are the Sun and the Moon at latitude 28.3, longitude -16.5, at 2027-01-09 06:30 UTC?");
});

test("the two heights agree within a degree, and nothing odd gets through", () => {
  const near = compareSky(check, JSON.stringify(sky(check.sunDeg + 0.6)));
  assert.deepEqual([near.status, near.agrees, near.moon], ["answered", true, { altDeg: 8.3, litPct: 4 }]);
  assert.equal(compareSky(check, sky(check.sunDeg + 3)).agrees, false);
  assert.equal(compareSky(check, sky(-20, { altitude: "<b>", illuminated: 4 })).moon, null);
  for (const bad of ["MCP tool error: busy", "", null, {}, sky("-12"), sky(NaN), sky(-200), { ok: false, reason: "no" }]) {
    assert.equal(compareSky(check, bad).status, "failed", JSON.stringify(bad));
  }
});

test("a first error is asked again once, and a site that is down is only reported", async () => {
  const clientOf = (...replies) => async () => ({ McpClient: class { async callTool(name, args) { asked.push([name, args]); const r = replies.shift(); if (r instanceof Error) throw r; return r; } } });
  let asked = [];
  const [second] = await askSky([check], { loadClient: clientOf("MCP tool error: busy", JSON.stringify(sky(check.sunDeg))) });
  assert.equal(second.agrees, true);
  assert.deepEqual(asked, [[HOLOVESSEL.tool, check.ask], [HOLOVESSEL.tool, check.ask]]);
  asked = [];
  const [down] = await askSky([check], { loadClient: clientOf(new TypeError("fetch failed")) });
  assert.deepEqual([down.status, down.reason, asked.length], ["failed", "Holovessel could not be reached.", 1]);
});

/* ---------- in the chat ---------- */

const transit = api.lookUp({ fromDate: "2027-01-14", nights: 14, show: "need_partner" }).transits.find((t) => t.reachPct === 100);
const event = eventFromId((await readJson(ROOT, "src/data/planets.json")).planets, transit.transitId);
const parse = (text) => JSON.parse(text);
/** A page with a handover, and a scripted chat that asks for a second opinion on it. */
async function askInChat(options) {
  await api.selectTransit(transit.transitId);
  const { handoverId } = api.stitchFor(transit.transitId, api.getPartners().map((p) => ({ partnerId: p.id, segments: toText(segmentsFrom(p, event)) })));
  const page = await openPage({ planner: ({ results }) => (results.length ? { text: results[0] } : { calls: [["website_second_opinion", { handoverId }]] }) }, options);
  holovessel.answer = ({ latitude, longitude, time }) => sky(Number(sunAltitude(parseUtc(time), latitude, longitude).toFixed(1)));
  const answer = await page.run("Double-check that it is dark there.");
  return { page, answer: answer.text, handoverId };
}

test("the chat asks Holovessel one fixed question per dome, after one yes, and never sends the visitor's place", async () => {
  const { page, answer, handoverId } = await askInChat();
  const { checks } = api.checksOf(handoverId);
  const sent = requestsTo(HOLOVESSEL.origin);
  const calls = sent.map((r) => parse(r.body)).filter((b) => b.method === "tools/call");
  assert.deepEqual(calls.map((c) => c.params), checks.map((c) => ({ name: "sky_now", arguments: c.ask })));
  assert.equal(page.log.confirms.length, 1);
  const { status, result } = parse(answer);
  assert.equal(status, "succeeded", answer);
  assert.ok(result.results.length === checks.length && result.results.every((r) => r.agrees));
  const words = JSON.stringify([sent, answer]);
  for (const secret of [HOME.latDeg, HOME.lonDeg, HOME.label]) assert.ok(!words.includes(String(secret)), String(secret));
});

test("a no in the chat means that Holovessel is never contacted", async () => {
  const { answer } = await askInChat({ confirm: false });
  assert.match(answer, /not started|cancelled|declined/i);
  assert.equal(requestsTo(HOLOVESSEL.origin).length, 0);
});

test("an ordinary chat message does not contact Holovessel or ask about it", async () => {
  const page = await openPage({ planner: () => ({ text: "Hello." }) });
  await page.run("Hi");
  assert.deepEqual([page.log.consents.length, requestsTo(HOLOVESSEL.origin).length], [0, 0]);
  assert.ok(store.getState());
});
