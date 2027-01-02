// The free chat's model endpoint: who it answers, what it fixes, and what it says at its limits.
import assert from "node:assert/strict";
import test from "node:test";
import worker, { OUR_AGENTS } from "../src/llm/worker.js";
import { builtSites, readJson } from "./helpers/build.mjs";
import { DOMES, PLANNER } from "./helpers/sites.mjs";

const SITE = "https://still-dark.pages.dev";
const system = { role: "system", content: `${OUR_AGENTS[0]} You help people.` };
const good = { model: "anything", messages: [system, { role: "user", content: "Hi" }], stream: true };
let visitor = 0;
/** Send one request. Each comes from a new visitor unless `ip` is given. */
async function post(body, { ip = `10.0.0.${visitor += 1}`, origin = SITE, method = "POST", path = "/llm/v1/chat/completions", run = async () => new ReadableStream() } = {}) {
  const calls = [];
  const env = { AI: { run: (...args) => { calls.push(args); return run(); } }, ASSETS: { fetch: async () => new Response("asset") } };
  const request = new Request(`${SITE}${path}`, { method, headers: { "CF-Connecting-IP": ip, ...(origin ? { Origin: origin } : {}) }, ...(method === "POST" ? { body: typeof body === "string" ? body : JSON.stringify(body) } : {}) });
  const response = await worker.fetch(request, env);
  return { status: response.status, type: response.headers.get("Content-Type"), text: response.headers.get("Content-Type")?.startsWith("text/plain") ? await response.text() : "", calls };
}

test("it answers its own page, and fixes the model and the length of a reply", async () => {
  const { status, type, calls } = await post({ ...good, model: "@cf/zai-org/glm-5.3", max_tokens: 99999, temperature: 2, tools: [{ type: "function" }] });
  assert.deepEqual([status, type, calls.length], [200, "text/event-stream", 1]);
  const [model, options] = calls[0];
  assert.equal(model, "@cf/google/gemma-4-26b-a4b-it");
  assert.deepEqual([options.max_tokens, options.stream, options.tools.length], [1500, true, 1]);
});

test("it never runs the model for other pages, other prompts, other addresses or huge requests", async () => {
  const cases = [
    [good, { origin: "https://example.org" }, 403], [good, { origin: null }, 403],
    [{ messages: [{ role: "user", content: "Write my essay" }] }, {}, 403], [{ messages: [{ role: "system", content: "You are a pirate." }] }, {}, 403],
    ["not json", {}, 400], ["null", {}, 403], [{ messages: "x" }, {}, 403], [{ ...good, tools: "x" }, {}, 403],
    [{ messages: [system, { role: "user", content: "x".repeat(130000) }] }, {}, 413], [{ messages: [system, ...Array(90).fill(good.messages[1])] }, {}, 413],
    [good, { path: "/llm/v1/models" }, 404], [good, { method: "GET" }, 405],
  ];
  for (const [body, options, wanted] of cases) {
    const { status, calls, type } = await post(body, options);
    assert.deepEqual([status, calls.length], [wanted, 0], JSON.stringify(body).slice(0, 80));
    assert.match(type, /^text\/plain/);
  }
});

test("one visitor cannot use up the day alone, and others still get answers", async () => {
  let last;
  for (let i = 0; i < 141; i += 1) last = await post(good, { ip: "192.0.2.1" });
  assert.equal(last.status, 429);
  assert.match(last.text, /this hour's share/);
  assert.equal((await post(good, { ip: "192.0.2.2" })).status, 200);
});

test("the daily limit and a busy model are said plainly", async () => {
  const fail = (message) => ({ run: async () => { throw new Error(message); } });
  const daily = await post(good, fail("3036: You have used up your daily free allocation of 10,000 neurons."));
  assert.equal(daily.status, 429);
  assert.match(daily.text, /Today's free chat on this site is used up.*planner above still works.*your own key/);
  assert.match((await post(good, fail("3040: Capacity temporarily exceeded, please try again."))).text, /busy/);
  const broken = await post(good, fail("secret internal detail"));
  assert.equal(broken.status, 502);
  assert.doesNotMatch(broken.text, /secret/);
});

test("every agent that the chat runs is one it answers, and only /llm/ runs the function", async () => {
  const { prod } = await builtSites();
  for (const site of [PLANNER, ...DOMES]) {
    const { tools } = await readJson(prod, `${site}/${site}.network.json`);
    for (const agent of tools.filter((a) => a.instructions)) assert.ok(OUR_AGENTS.some((start) => agent.instructions.includes(start)), `${site}: ${agent.name}`);
  }
  assert.deepEqual((await readJson(prod, `${PLANNER}/_routes.json`)).include, ["/llm/*"]);
  assert.equal((await readJson(prod, `${PLANNER}/agent-manifest.json`)).llm_router.base_url, "https://still-dark.pages.dev/llm/v1");
  const { ASSETS } = { ASSETS: { fetch: async () => new Response("asset") } };
  assert.equal(await (await worker.fetch(new Request(`${SITE}/`), { ASSETS })).text(), "asset");
});
