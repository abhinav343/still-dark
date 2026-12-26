// Holding time from the page, with a stand-in for the dome's window.
import assert from "node:assert/strict";
import test from "node:test";
import { holdAtDome } from "../src/planner/hold.js";

const ARGS = { raDeg: 1, decDeg: 2, start: "2027-01-14T21:35Z", end: "2027-01-15T00:50Z" };
let count = 0;

/** One attempt. `answer` is what the dome's window replies, or a function that throws. */
async function attempt({ answer, popup = {}, bridge = "./bridge/action-bridge.html", connect = async () => {} } = {}) {
  const id = `dome_${count += 1}`;
  const partner = { id, label: "Test Dome", origin: `http://${id}.test` };
  const seen = { opened: [], sent: [], closed: 0 };
  const before = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ networks: [{ name: id }], actions: { version: 1, bridge } });
  try {
    const result = await holdAtDome(partner, ARGS, {
      openWindow: (url) => { seen.opened.push(url); return popup; },
      loadTransport: async () => ({
        setActionWindowPrompt() {},
        ActionBridgeClient: class {
          connect = connect;
          async request(type, payload) { seen.sent.push(payload); return typeof answer === "function" ? answer() : answer; }
          dispose() { seen.closed += 1; }
        },
      }),
    });
    return { result, seen, partner };
  } finally { globalThis.fetch = before; }
}

test("a confirmed hold gives back the reference and times, and nothing else", async () => {
  const { result, seen, partner } = await attempt({ answer: { reference: "TD-7K2M9", start: ARGS.start, end: ARGS.end, contact: "someone" } });
  assert.deepEqual(result, { status: "held", reference: "TD-7K2M9", reason: null, start: ARGS.start, end: ARGS.end });
  assert.deepEqual(seen.opened, [`${partner.origin}/bridge/action-bridge.html`]);
  assert.deepEqual(seen.sent.map((s) => [s.name, s.args]), [["hold_time", ARGS]]);
  assert.equal(seen.closed, 1);
});

test("a refusal gives the dome's reason", async () => {
  const { result } = await attempt({ answer: { ok: false, reason: "Closed that night." } });
  assert.deepEqual([result.status, result.reason], ["refused", "Closed that night."]);
});

test("a blocked window sends nothing and says how to go on", async () => {
  const { result, seen } = await attempt({ popup: null });
  assert.equal(result.status, "refused");
  assert.match(result.reason, /Allow popups/);
  assert.equal(seen.sent.length, 0);
});

test("a window that never connects held nothing", async () => {
  const { result, seen } = await attempt({ connect: async () => { throw new Error("Action bridge unavailable."); } });
  assert.equal(result.status, "refused");
  assert.match(result.reason, /Nothing was held/);
  assert.equal(seen.sent.length, 0);
});

test("a window closed too early, or an answer that makes no sense, is an unknown outcome", async () => {
  for (const answer of [() => { throw new Error("closed"); }, {}, null, { reference: "X", start: "soon", end: "later" }]) {
    const { result } = await attempt({ answer });
    assert.equal(result.status, "unknown", JSON.stringify(answer));
    assert.equal(result.reference, null);
  }
});

test("a dome that turns the site away, or a window closed first, held nothing", async () => {
  for (const words of ["Action is not exposed to this caller.", "User declined; action not started."]) {
    const { result } = await attempt({ answer: () => { throw new Error(words); } });
    assert.equal(result.status, "refused", words);
    assert.match(result.reason, /Nothing was held/);
  }
});

test("a bridge on another site is never opened", async () => {
  const { result, seen } = await attempt({ bridge: "https://elsewhere.test/bridge.html" });
  assert.equal(result.status, "refused");
  assert.deepEqual(seen.opened, []);
});
