// Uses the built sites as a visitor would, in Chrome: first with no key, then with the chat
// and a scripted model in place of a provider. Run `npm run build` first.
// Usage: node tests/browser/smoke.mjs [folder for screenshots]
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { serveAll } from "../../scripts/serve.mjs";
import { Chrome, sleep } from "./chrome.mjs";

const folder = process.argv[2];
if (folder) await mkdir(folder, { recursive: true });
const KEY = "sk-test-FAKEFAKEFAKEFAKE0123456789";
const ROUTER = "https://api.otari.ai";
const parse = (text) => { try { return JSON.parse(text); } catch { return null; } };

const sites = await serveAll();
const [planner] = sites.map((s) => s.origin);
const chrome = await Chrome.start();
const sent = [], routed = [], routedKeys = new Set();
let model = null;
chrome.log = (request) => sent.push(request);
chrome.handlers.push(
  // A fixed forecast, so the run does not depend on the weather service.
  ({ url }) => {
    if (!url.startsWith("https://api.open-meteo.com/")) return null;
    const day = Date.parse(`${new URL(url).searchParams.get("start_date")}T00:00Z`) / 1000;
    const time = Array.from({ length: 72 }, (_, i) => day + i * 3600);
    return { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ hourly: { time, cloud_cover: time.map(() => 20) } }) };
  },
  ({ url, method, postData }) => {
    if (!url.startsWith(ROUTER)) return null;
    if (method !== "POST") return { status: method === "OPTIONS" ? 204 : 404 };
    const { text = "", calls = [] } = model(JSON.parse(postData));
    const delta = calls.length
      ? { tool_calls: calls.map(([name, args], index) => ({ index, id: `call-${sent.length}-${index}`, type: "function", function: { name, arguments: JSON.stringify(args) } })) }
      : { content: text };
    const chunk = { id: "x", object: "chat.completion.chunk", model: "scripted", choices: [{ index: 0, delta, finish_reason: calls.length ? "tool_calls" : "stop" }] };
    return { headers: { "Content-Type": "text/event-stream" }, body: `data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n` };
  },
  // OpenRouter's usual free model is always busy here.
  ({ url, method, postData, headers }) => {
    if (!url.startsWith("https://openrouter.ai/")) return null;
    if (method !== "POST") return { status: method === "OPTIONS" ? 204 : 404 };
    routed.push(JSON.parse(postData).model);
    routedKeys.add(headers.Authorization || headers.authorization);
    return { status: 429, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ error: { message: "Provider returned error", code: 429 } }) };
  },
  // Nothing else may leave this computer.
  ({ url }) => (/^(https?:\/\/(localhost|127\.0\.0\.1)[:/]|blob:|data:|about:)/.test(url) ? null : { status: 403 }),
);
const shot = (page, name, full) => folder && page.shot(path.join(folder, `${name}.png`), full);
const step = (text) => console.log(`ok  ${text}`);

/** Answer in the dome's own window. */
async function decideInDomeWindow(confirm) {
  const popup = await chrome.page((p) => p.opened && !p.used);
  popup.used = true;
  await popup.until("document.querySelector('.hold form')", "the hold form");
  const address = await popup.eval("location.origin");
  await shot(popup, `hold-window-${confirm ? "yes" : "no"}`);
  await popup.click(".hold button", confirm ? "Hold this time" : "Don't hold").catch(() => {});
  return address;
}

let failed = null;
try {
  /* ---------- no key ---------- */
  const page = await chrome.open(`${planner}/`);
  page.used = true;
  await page.until("document.querySelectorAll('#results-list > *').length > 3", "the first results");
  await shot(page, "1-opening");
  await page.click("#results-list button, #results-list a", "");
  await page.click("#ask-all");
  await page.until("document.querySelectorAll('#ask-list blockquote').length === 3", "three questions to approve");
  const before = sent.filter((r) => /:840[234]\//.test(r.url)).length;
  assert.equal(before, 0, "a dome was contacted before anyone agreed");
  await shot(page, "2-consent");
  for (let i = 0; i < 3; i += 1) await page.click("#ask-list button", "Ask");
  await page.until("document.querySelectorAll('#ask-list .is-answered').length === 3", "three answers", 60000);
  step("three domes answered after consent, and none was contacted before");

  await page.click("#plan-body button", "Use this plan");
  await page.until("document.body.classList.contains('has-plan')", "the plan");
  await page.click("#plan-body button", "Hold this time");
  assert.match(await decideInDomeWindow(false), /:840[234]$/);
  await page.until("document.querySelector('#plan-body').innerText.includes('chose not to hold')", "the refusal");
  await page.click("#plan-body button", "Try again");
  await decideInDomeWindow(true);
  const held = await page.until("document.querySelector('#plan-body .held')?.textContent", "the reference");
  assert.match(held, /[A-Z]+-[0-9A-Z]{5}/);
  await shot(page, "3-plan", true);
  step(`time held in the dome's own window: ${held}`);
  assert.equal(sent.filter((r) => r.url.startsWith(ROUTER)).length, 0);
  step("no model was called without a key");

  /* ---------- with a key and a scripted model ---------- */
  await page.eval("import('./planner/api.js').then((m) => m.clearPlan())");
  const id = await page.eval("import('./planner/store.js').then((m) => m.store.getState().selected.transitId)");
  const question = await page.eval("import('./planner/store.js').then(async (m) => (await import('./planner/api.js')).partnerQuestion(m.store.getState().selected.transitId))");
  let hold = false;
  model = ({ messages, tools = [] }) => {
    const names = tools.map((t) => t.function?.name);
    const results = messages.slice(messages.findLastIndex((m) => m.role === "user")).filter((m) => m.role === "tool").map((m) => String(m.content));
    const last = parse(results.at(-1));
    if (names.includes("handover_desk")) {
      if (!results.length) return { calls: [["handover_desk", { request: `${hold ? "Hold time" : "Handover"} for ${id}` }]] };
      const handoverId = results.join(" ").match(/h-[0-9a-z]{7}/)?.[0];
      if (!hold && results.length === 1 && handoverId) return { calls: [["website_use_plan", { transitId: id, handoverId }]] };
      return { text: `Done. ${last?.text || results.at(-1)}` };
    }
    if (names.includes("tenerife_dome")) {
      if (!results.length) return { calls: [["website_get_transit", { transitId: id }]] };
      if (results.length === 1) return { calls: (hold ? [hold.dome] : ["tenerife_dome", "nsw_dome", "atacama_dome"]).map((d) => [d, { request: hold ? `Hold RA ${question.args.raDeg} Dec ${question.args.decDeg} from ${hold.start} to ${hold.end} UTC.` : question.text }]) };
      if (hold) return { text: results.at(-1) };
      if (last?.result?.handoverId) return { text: `Handover ${last.result.handoverId}, ${last.result.coveragePct}% covered.` };
      const answers = results.slice(1).map((r) => parse(parse(r)?.text)).filter((a) => a?.partnerId && a.segments?.length).map(({ partnerId, segments }) => ({ partnerId, segments }));
      return { calls: [["website_stitch_handover", { transitId: id, answers }]] };
    }
    const system = JSON.stringify(messages[0]);
    const partnerId = { "Tenerife Dome": "tenerife_dome", "New South Wales Dome": "nsw_dome", "Atacama Dome": "atacama_dome" }[["Tenerife Dome", "New South Wales Dome", "Atacama Dome"].find((l) => system.includes(l))];
    if (results.length) return { text: JSON.stringify({ partnerId, ...last?.result, ...(last?.result ? {} : { note: results.at(-1) }) }) };
    return hold ? { calls: [["website_hold_time", { raDeg: question.args.raDeg, decDeg: question.args.decDeg, start: hold.start, end: hold.end }]] } : { calls: [["website_check_window", question.args]] };
  };
  await page.eval("document.querySelector('.settings-drawer').open = true");
  await page.type("#ns-key", KEY);
  await page.click("#ns-apply");
  // The runtime may load the page again with the key.
  await sleep(1500);
  await page.until("document.querySelector('#ns-input') && document.querySelectorAll('#results-list > *').length > 3", "the page with a key");
  await page.type("#ns-input", "Get someone to take the rest of it.");
  await page.click("#ns-send");
  for (let i = 0; i < 3; i += 1) {
    await page.until("[...document.querySelectorAll('#ns-msgs [data-d=allow]')].some((b) => b.offsetParent)", `consent card ${i + 1}`, 40000);
    if (!i) await shot(page, "4-chat-consent");
    await page.click("#ns-msgs [data-d=allow]");
  }
  await page.until("document.querySelector('dialog.assistant-review[open]')", "the plan dialog", 60000);
  assert.equal(await page.eval("document.body.classList.contains('has-plan')"), false, "the plan was used before anyone agreed");
  await shot(page, "5-plan-dialog");
  await page.click("dialog.assistant-review button", "Use this plan");
  await page.until("document.body.classList.contains('has-plan')", "the plan from the chat");
  await page.until("document.querySelector('#ns-msgs').innerText.includes('Done.')", "the answer");
  await shot(page, "6-chat-done");
  step("the chat asked three domes, joined the answers and set the plan after its dialog");

  const leg = await page.eval("import('./planner/store.js').then((m) => m.store.getState().plan.handover.legs.find((l) => l.observer !== 'home'))");
  // The time held above is in the way, as it should be. Clear it at the dome for this part.
  const dome = await chrome.open(`${sites.find((s) => s.origin.endsWith({ tenerife_dome: "8402", nsw_dome: "8403", atacama_dome: "8404" }[leg.observer])).origin}/`);
  dome.used = true;
  await dome.until("document.querySelector('#held-list')?.innerText.includes('-')", "the hold on the dome's own page");
  await shot(dome, "7-dome", true);
  step("the dome's own page lists the held time");
  await dome.eval("localStorage.clear()");
  hold = { dome: leg.observer, start: leg.start, end: leg.end };
  await page.type("#ns-input", "Hold that time.");
  await page.click("#ns-send");
  await page.until("[...document.querySelectorAll('#ns-msgs [data-d=allow]')].some((b) => b.offsetParent)", "consent to ask for a hold");
  await page.click("#ns-msgs [data-d=allow]");
  await page.click("#ns-msgs [data-d=open]");
  await decideInDomeWindow(true);
  await page.until("/[A-Z]+-[0-9A-Z]{5}/.test([...document.querySelectorAll('#ns-msgs .ns-msg.bot')].at(-1).innerText)", "the reference in the chat");
  await shot(page, "8-chat-hold");
  step("the chat held time in the dome's own window");

  /* ---------- what left the page ---------- */
  const withKey = sent.filter((r) => JSON.stringify([r.url, r.headers, r.postData]).includes(KEY));
  assert.ok(withKey.length, "the key was never sent, so this check proves nothing");
  // On local addresses only, the runtime also keeps the key in a cookie, so this page's own
  // server sees it there. safety.test.mjs checks that it does not on a public address.
  assert.deepEqual(withKey.map((r) => new URL(r.url).origin).filter((o) => o !== ROUTER && o !== planner), [], "the key went somewhere else");
  assert.ok(withKey.filter((r) => r.url.startsWith(planner)).every((r) => !JSON.stringify([r.url, r.postData]).includes(KEY)), "the key was in an address or a body");
  const home = sent.filter((r) => /32\.78|78\.96/.test(JSON.stringify([r.url, r.headers, r.postData])));
  assert.deepEqual(home.map((r) => r.url), []);
  step("the key went only to the model router, and the home position went nowhere");
  const errors = [...chrome.pages.values()].flatMap((p) => p.errors).filter((e) => !/api\.otari\.ai|favicon\.ico/.test(e));
  assert.deepEqual(errors, [], "errors in the browser console");
  step("no errors in the console and nothing blocked by the security policy");

  /* ---------- a busy free model ---------- */
  // The dome's tab is in front, and Chrome slows the pages behind it.
  await page.send("Page.bringToFront");
  await page.eval(`(() => { document.querySelector('.settings-drawer').open = true;
    const set = (id, value) => { const e = document.querySelector(id); e.value = value; for (const t of ['input', 'change']) e.dispatchEvent(new Event(t, { bubbles: true })); };
    set('#ns-key', 'sk-or-v1-FAKEFAKEFAKE'); set('#ns-router', 'https://openrouter.ai/api/v1'); set('#ns-model', 'google/gemma-4-31b-it:free'); window.before = true; document.querySelector('#ns-apply').click(); })()`);
  const again = "!window.before && document.querySelector('#ns-input') && window.__nsweb && !document.querySelector('#agent-app').classList.contains('needs-key')";
  await page.until(again, "the page with OpenRouter");
  await page.type("#ns-input", "Which transits need a partner?");
  await page.click("#ns-send");
  await page.until("document.querySelector('#assistant-notices button')", "the offer of another free model");
  assert.match(await page.eval("document.querySelector('#assistant-notices').innerText"), /NVIDIA logs what is sent there/);
  assert.ok(routed.length && routed.every((m) => m === "google/gemma-4-31b-it:free"), "another model was used before anyone agreed");
  await page.until("(() => { const r = document.querySelector('#assistant-notices button').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; })()", "the offer to be in view");
  await shot(page, "9-busy-model");
  routed.length = 0;
  await page.eval("window.before = true");
  await page.click("#assistant-notices button");
  await page.until(again, "the page with the other model");
  assert.match(await page.eval("document.querySelector('#assistant-status').innerText"), /uses NVIDIA's free model/);
  await page.type("#ns-input", "Which transits need a partner?");
  await page.click("#ns-send");
  await page.until("document.querySelector('#assistant-notices').innerText.includes('busy too')", "advice to wait");
  assert.ok(routed.length && routed.every((m) => m === "nvidia/nemotron-3.5-super-vl:free"), `asked ${routed}`);
  assert.equal(await page.eval("document.querySelectorAll('#assistant-notices button').length"), 0);
  // An answer that is only a form is still an answer.
  const turn = (form) => page.eval(`(() => { const { trace } = window.__nsweb, id = trace.start('run', {}); trace.note('agent_result', { text: '', presentation: ${form} }); trace.end(id, { answerPreview: '' }); return document.querySelector('#assistant-notices').innerText; })()`);
  assert.equal(await turn("{ type: 'form' }"), "");
  assert.match(await turn("undefined"), /sent no answer/);
  // The runtime cuts a long question at 140 characters. The visitor must see all of it.
  const long = `Can you observe ${"this star ".repeat(20)}until dawn?`;
  await page.eval(`void window.__nsweb.engine.onConsent({ peerOrigin: 'localhost:8402', peerLabel: 'x', requestText: ${JSON.stringify(long)} })`);
  assert.ok((await page.eval("[...document.querySelectorAll('.ns-consent-req')].at(-1).innerText")).includes(long), "the consent card hides part of the question");
  await page.click("#ns-msgs [data-d=decline]");
  assert.deepEqual([...routedKeys], ["Bearer sk-or-v1-FAKEFAKEFAKE"], "the visitor's key was not kept");
  step("a busy free model led to an offer, and the other model was used only after a click");
} catch (error) {
  failed = error;
  for (const [i, p] of [...chrome.pages.values()].filter((x) => x.isWindow).entries()) if (folder) await p.shot(path.join(folder, `failed-${i}.png`)).catch(() => {});
  console.error(`FAILED ${error.message}`);
  console.error([...chrome.pages.values()].flatMap((p) => p.errors).slice(0, 10).join("\n"));
} finally {
  await chrome.stop();
  for (const { server } of sites) { server.close(); server.closeAllConnections(); }
}
process.exitCode = failed ? 1 : 0;
