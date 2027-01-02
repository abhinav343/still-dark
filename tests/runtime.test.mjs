// Both planner agents through the real runtime, with a scripted model (helpers/harness.mjs).
import assert from "node:assert/strict";
import test from "node:test";
import { HOME, KEY, ROUTER, api, dead, openPage, origins, requests, requestsTo, store } from "./helpers/harness.mjs";
import { DOMES } from "./helpers/sites.mjs";

const FROM = { fromDate: "2027-01-14", nights: 14, show: "need_partner" };
const transit = api.lookUp(FROM).transits.find((t) => t.reachPct === 100 && t.depthPct >= 0.6 && t.vmag <= 12.5);
assert.ok(transit, "no transit in mid-January that the domes can complete");
const question = api.partnerQuestion(transit.transitId);
const domeOrigins = DOMES.map((d) => origins[d]);
const parse = (text) => { try { return JSON.parse(text); } catch { return null; } };

/** A script that hands over, asks the named domes, stitches and reports the handoverId. */
function script({ domes = DOMES, extraCalls = [], usePlan = false } = {}) {
  return {
    planner: ({ results }) => {
      if (!results.length) return { calls: [["handover_desk", { request: `Handover for ${transit.transitId}` }]] };
      const id = results[0].match(/h-[0-9a-z]+/)?.[0];
      if (usePlan && results.length === 1) return { calls: [["website_use_plan", { transitId: transit.transitId, handoverId: id }]] };
      return { text: parse(results[0]).text };
    },
    desk: ({ results }) => {
      if (!results.length) return { calls: [["website_get_transit", { transitId: transit.transitId }]] };
      if (results.length === 1) {
        return { calls: [...domes, ...extraCalls].map((d) => [d, { request: parse(results[0]).result.partnerRequest }]) };
      }
      const stitched = results.map(parse).find((r) => r?.result?.handoverId);
      if (stitched) return { text: `Handover ${stitched.result.handoverId}, coverage ${stitched.result.coveragePct}%.` };
      const answers = [];
      for (const text of results.slice(1)) {
        const offer = parse(parse(text)?.text); // a partner's reply arrives as {text, ...}
        if (offer?.segments) answers.push({ partnerId: offer.partnerId, segments: offer.segments, ...(offer.cloudPct == null ? {} : { cloudPct: offer.cloudPct }) });
      }
      if (!answers.length) return { text: "No partner answered." };
      return { calls: [["website_stitch_handover", { transitId: transit.transitId, answers }]] };
    },
    dome: ({ results, label }) => {
      if (!results.length) return { calls: [["website_check_window", question.args]] };
      const partnerId = { "Tenerife Dome": "tenerife_dome", "New South Wales Dome": "nsw_dome", "Atacama Dome": "atacama_dome" }[label];
      return { text: JSON.stringify({ partnerId, ...parse(results[0]).result }) };
    },
  };
}

test("a website tool call succeeds", async () => {
  const page = await openPage({
    planner: ({ results }) => results.length ? { text: results[0] } : { calls: [["website_get_night_state", {}]] },
  });
  const answer = await page.run("What can you do tonight?");
  const receipt = JSON.parse(answer.text);
  assert.equal(receipt.status, "succeeded", answer.text);
  assert.equal(receipt.result.partners.length, 3);
  assert.deepEqual([...page.log.offered.planner].sort(), ["handover_desk", "render_cruse", "website_find_transits", "website_get_night_state", "website_get_transit", "website_second_opinion", "website_use_plan"]);
});

test("night_planner hands off to handover_desk, which asks all three domes and stitches", async () => {
  const page = await openPage(script());
  const answer = await page.run("Get someone to take the rest of it.");
  assert.match(answer.text, /Handover h-[0-9a-z]+, coverage \d+%/, `${answer.text} :: ${JSON.stringify(page.log.results)}`);
  assert.ok(page.log.offered.desk.includes("website_stitch_handover") && !page.log.offered.desk.includes("website_use_plan"));
  assert.equal(page.log.consents.length, 3);
  assert.deepEqual(page.log.consents.map((c) => new URL(`http://${c.peerOrigin}`).host).sort(), domeOrigins.map((o) => new URL(o).host).sort());
  for (const card of page.log.consents) {
    assert.equal(card.requestText, question.text);
    assert.match(card.peerLabel, /demo/i);
  }
  assert.deepEqual(page.log.partnerCalls.map((c) => c.dome).sort(), [...DOMES].sort());
  // A dome's desk on this page is offered no action of this page.
  assert.ok(!page.log.offered.dome.some((n) => /use_plan|find_transits|stitch|night_state/.test(n)), page.log.offered.dome.join());
});

test("use_plan asks first and does nothing when declined; approved, it sets the plan", async () => {
  api.clearPlan();
  const declined = await openPage(script({ usePlan: true }), { confirm: false });
  await declined.run("Hand it over and put the plan on the page.");
  assert.equal(declined.log.confirms.length, 1);
  assert.equal(declined.log.confirms[0][0].action, "use_plan");
  assert.equal(declined.log.confirms[0][0].effect, "irreversible");
  assert.equal(declined.log.confirms[0][0].arguments.transitId, transit.transitId);
  assert.equal(parse(declined.log.results.planner.at(-1))?.status, "cancelled", declined.log.results.planner.at(-1));
  assert.equal(store.getState().plan, null);

  const approved = await openPage(script({ usePlan: true }));
  await approved.run("Hand it over and put the plan on the page.");
  assert.equal(parse(approved.log.results.planner.at(-1))?.result?.ok, true, approved.log.results.planner.at(-1));
  assert.equal(store.getState().plan?.transit.transitId, transit.transitId);
  api.clearPlan();
});

test("a partner origin outside allowed_peers is refused and never contacted", async () => {
  const page = await openPage(script({ domes: [], extraCalls: ["evil_net"] }));
  page.engine.top.network.getAgentSpec("handover_desk").tools.push("https://evil.example/evil_net");
  await page.run("Ask them.");
  assert.match(page.log.results.desk.join(" "), /not in .*allowed_peers/i);
  assert.deepEqual(requestsTo("https://evil.example"), []);
});

test("a declined consent contacts nothing", async () => {
  const page = await openPage(script(), { consent: "decline" });
  const answer = await page.run("Ask them.");
  assert.equal(page.log.consents.length, 3);
  for (const origin of domeOrigins) assert.deepEqual(requestsTo(origin), [], origin);
  assert.deepEqual(page.log.partnerCalls, []);
  assert.equal(page.log.results.desk.filter((r) => /user declined/i.test(r)).length, 3, page.log.results.desk.join("\n"));
  assert.match(answer.text, /No partner answered/);
});

test("a dead partner gives an error the agent sees, and the others still answer", async () => {
  const page = await openPage(script());
  dead.add(origins.atacama_dome);
  const answer = await page.run("Ask them.");
  const failed = page.log.results.desk.filter((r) => /error/i.test(r) && /fetch|atacama|8404/i.test(r));
  assert.equal(failed.length, 1, page.log.results.desk.join("\n"));
  assert.deepEqual(page.log.partnerCalls.map((c) => c.dome).sort(), ["nsw_dome", "tenerife_dome"]);
  assert.ok(answer.text);
});

test("the remote call limit holds: one call a partner, four a message", async () => {
  const extra = ["p4_net", "p5_net"];
  const page = await openPage(script({ extraCalls: [...extra, "tenerife_dome"] }));
  for (const name of extra) {
    page.engine.top.network.getAgentSpec("handover_desk").tools.push(`https://${name.replace("_", "-")}.example/${name}`);
    page.engine.top.manifest.allowed_peers.push(`https://${name.replace("_", "-")}.example`);
  }
  await page.run("Ask everyone, twice.");
  const results = page.log.results.desk.join("\n");
  assert.equal(page.log.consents.length, 4);
  assert.match(results, /limit of 4 third-party calls/);
  assert.deepEqual(requestsTo("https://p5-net.example"), []);
  assert.equal(page.log.partnerCalls.filter((c) => c.dome === "tenerife_dome").length, 1);
});

test("the key goes to the model router and nowhere else", async () => {
  const page = await openPage(script({ usePlan: true }));
  await page.run("Hand it over.");
  api.clearPlan();
  const routed = requests.filter((r) => r.url === ROUTER);
  assert.ok(routed.length >= 10, "planner, desk and three domes all used the router");
  for (const r of routed) {
    assert.ok(r.headers.includes(`Bearer ${KEY}`));
    assert.ok(!r.body.includes(KEY), "key in a prompt");
  }
  for (const r of requests.filter((r) => r.url !== ROUTER)) assert.ok(!JSON.stringify(r).includes(KEY), `key sent to ${r.url}`);
  assert.ok(!JSON.stringify(page.log.partnerCalls).includes(KEY));
  assert.ok(!JSON.stringify(page.log.consents).includes(KEY));
});

test("the home position reaches no model, partner or service", async () => {
  const page = await openPage(script({ usePlan: true }));
  await page.run("Hand it over.");
  api.clearPlan();
  const everything = JSON.stringify([requests, page.log.partnerCalls, page.log.consents]);
  for (const secret of [String(HOME.latDeg), String(HOME.lonDeg)]) assert.ok(!everything.includes(secret), secret);
  // Partners get neither the label nor the position.
  const outward = JSON.stringify([page.log.partnerCalls, page.log.consents, requests.filter((r) => r.url !== ROUTER)]);
  assert.ok(!outward.includes(HOME.label));
});
