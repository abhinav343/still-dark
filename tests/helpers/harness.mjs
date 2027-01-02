// Runs the built planner network in the real runtime Engine, in Node, with no network.
// - fetch is replaced: site files come from the built folders, the model router is scripted,
//   the weather service is a stand-in, anything else fails. Every request is recorded.
// - Node has no frames, so the action bridge is stood in for: each dome's own
//   bridge/bridge-actions.js is registered directly, for the callers its bridge allows.
// The scripted-model idea follows the vendored template's tests (agentify-website skill,
// templates/tests/scripted_model.mjs, Apache-2.0); the code here is our own.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { Engine } from "../../vendor/agentic-web/skills/agentify-website/runtime/engine.js";
import { ROOT, builtSites, readJson } from "./build.mjs";
import { DOMES, PLANNER } from "./sites.mjs";

export const KEY = "sk-test-FAKEFAKEFAKEFAKE0123456789";
export const HOME = { label: "Qzx Backyard Shed", latDeg: 32.7777, lonDeg: 78.7777, minAltDeg: 30, maxSunAltDeg: -12 };
export const ROUTER = "https://api.otari.ai/api/v1/chat/completions";

export const origins = (await readJson(ROOT, "config/origins.json")).local;
const dist = (await builtSites()).local;
const load = (network, file) => import(pathToFileURL(path.join(dist, network, file)).href);

// The tests use nights in January 2027. The clock runs on from the 12th, so they never go stale.
const realNow = Date.now;
const shift = Date.parse("2027-01-12T00:00Z") - realNow();
Date.now = () => realNow() + shift;

/** Every request made through fetch: { url, method, headers, body }. */
export const requests = [];
export const dead = new Set();
/** How the stand-in for Holovessel answers sky_now, or null for a site that is down. */
export const holovessel = { answer: null };
let model = null;

globalThis.location = { origin: origins[PLANNER] };
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(String(input));
  const record = { url: url.href, method: init.method || "GET", headers: JSON.stringify(init.headers || {}), body: String(init.body || "") };
  requests.push(record);
  if (dead.has(url.origin)) throw new TypeError("fetch failed");
  if (url.href === ROUTER) return reply(await model(JSON.parse(record.body)));
  if (url.origin === "https://api.open-meteo.com") {
    const day = Date.parse(`${url.searchParams.get("start_date")}T00:00Z`) / 1000;
    const time = Array.from({ length: 48 }, (_, i) => day + i * 3600);
    return Response.json({ hourly: { time, cloud_cover: time.map(() => 30) } });
  }
  if (url.href === "https://aphrogenes.com/holovessel/mcp" && holovessel.answer) {
    const { id, method, params } = JSON.parse(record.body);
    if (id === undefined) return new Response(null, { status: 202 });
    const result = method === "tools/call" ? { content: [{ type: "text", text: JSON.stringify(holovessel.answer(params.arguments)) }] } : { protocolVersion: "2025-06-18", capabilities: {} };
    return Response.json({ jsonrpc: "2.0", id, result });
  }
  const network = Object.keys(origins).find((n) => origins[n] === url.origin);
  if (!network) throw new TypeError(`no network in tests: ${url.href}`);
  try {
    let body = await readFile(path.join(dist, network, decodeURIComponent(url.pathname)), "utf8");
    // Node cannot import a module over http, so the planner's is registered from disk below.
    if (network === PLANNER && url.pathname === "/agent-manifest.json") {
      const manifest = JSON.parse(body);
      delete manifest.actions.module;
      body = JSON.stringify(manifest);
    }
    return new Response(body);
  } catch {
    return new Response("Not found", { status: 404 });
  }
};

/** One streamed chat reply: {text} or {calls: [[tool, args], ...]}. */
function reply({ text = "", calls = [] }) {
  const delta = calls.length
    ? { tool_calls: calls.map(([name, args], index) => ({ index, id: `call-${requests.length}-${index}`, type: "function", function: { name, arguments: JSON.stringify(args ?? {}) } })) }
    : { content: text };
  const chunk = { model: "alibaba/qwen3.8-flash", choices: [{ delta, finish_reason: calls.length ? "tool_calls" : "stop" }] };
  return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { "Content-Type": "text/event-stream" } });
}

export const api = await load(PLANNER, "planner/api.js");
await api.ready();
const { store } = await load(PLANNER, "planner/store.js");
export { store };
api.setHome(HOME);

/**
 * A fresh page: a new Engine with the planner loaded.
 *
 * `agents` scripts the model: planner, desk and dome functions, each given
 * { results, names, messages, label } and returning {text} or {calls}.
 */
export async function openPage(agents, { consent = "allow", confirm = true } = {}) {
  const log = { consents: [], confirms: [], offered: {}, results: {}, partnerCalls: [] };
  requests.length = 0;
  dead.clear();
  holovessel.answer = null;
  model = async ({ messages, tools = [] }) => {
    const names = tools.map((t) => t.function.name);
    const system = messages[0].content;
    const agent = names.includes("handover_desk") ? "planner" : names.includes("tenerife_dome") ? "desk" : "dome";
    const label = agent === "dome" ? ["Tenerife Dome", "New South Wales Dome", "Atacama Dome"].find((l) => system.includes(l)) : undefined;
    const results = messages.filter((m) => m.role === "tool").map((m) => String(m.content));
    log.offered[agent] = names;
    log.results[label || agent] = results;
    if (!agents[agent]) throw new Error(`the script has no ${agent} agent`);
    return agents[agent]({ results, names, messages, label });
  };
  const engine = new Engine({ originUrl: origins[PLANNER], byokKey: KEY });
  engine.onConsent = async (info) => { log.consents.push(info); return typeof consent === "function" ? consent(info) : consent; };
  engine.onActionConfirm = async (items) => { log.confirms.push(items); return confirm; };
  await engine.loadTop();
  const register = (network, base) => engine.actions.register.bind(engine.actions, { base, network });
  await (await load(PLANNER, "site-actions.js")).registerActions({ register: register(PLANNER, engine.top.base) });
  engine.actions.remoteLoads = new Map();
  for (const dome of DOMES) {
    const add = register(dome, origins[dome]);
    await (await load(dome, "bridge/bridge-actions.js")).registerActions({
      register(definition) {
        const callers = definition.callerOrigins || [];
        if (!callers.includes("*") && !callers.includes(origins[PLANNER])) return;
        add({ ...definition, execute: (args, context) => { log.partnerCalls.push({ dome, name: definition.name, args }); return definition.execute(args, context); } });
      },
    });
    engine.actions.remoteLoads.set(`${origins[dome]}::${dome}`, Promise.resolve());
  }
  return { engine, log, run: (text) => engine.runTurn(text) };
}

export const requestsTo = (origin) => requests.filter((r) => new URL(r.url).origin === origin);
