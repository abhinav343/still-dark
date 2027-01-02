// The published files of all four built sites against ARCHITECTURE.md and the
// MVP Profile 0.3 sections 2.1 and 3.3.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cp, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { before } from "node:test";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { applyHeaders } from "../scripts/headers.mjs";
import { SecretScan } from "../vendor/agentic-web/conformance/secret_scan.mjs";
import { Engine } from "../vendor/agentic-web/skills/agentify-website/runtime/engine.js";
import { AgentNetwork, validateNetwork } from "../vendor/agentic-web/skills/agentify-website/runtime/kernel.js";
import { ROOT, builtSites, readJson } from "./helpers/build.mjs";
import { DOMES, PLANNER, SITES } from "./helpers/sites.mjs";
import { HOLOVESSEL } from "../src/planner/second-look.js";

const run = promisify(execFile);
const origins = await readJson(ROOT, "config/origins.json");
let dist;
before(async () => { dist = await builtSites(); });

const siteFile = (env, site, file) => path.join(dist[env], site, file);
/** Agents only: the build adds a data entry {name, toolbox} for each website tool listed. */
const agentsOf = (network) => network.tools.filter((a) => !a.toolbox);
const load = async (env, site) => ({
  manifest: await readJson(siteFile(env, site, "agent-manifest.json")),
  network: await readJson(siteFile(env, site, `${site}.network.json`)),
});

/** The site's own text files: not the vendored runtime. */
async function ownFiles(env, site) {
  const root = path.join(dist[env], site);
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  return entries.filter((e) => e.isFile())
    .map((e) => path.relative(root, path.join(e.parentPath, e.name)).replaceAll("\\", "/"))
    .filter((f) => !f.startsWith("runtime/") && (/\.(html|js|mjs|json|css|hocon|svg|txt)$/.test(f) || f === "_headers"));
}

for (const env of ["local", "prod"]) {
  for (const site of SITES) {
    test(`${env} ${site}: manifest names one network with its front agent`, async () => {
      const { manifest, network } = await load(env, site);
      assert.ok(manifest.brand?.trim());
      assert.equal(manifest.networks.length, 1);
      const entry = manifest.networks[0];
      assert.equal(entry.name, site);
      assert.equal(entry.front_man, site === PLANNER ? "night_planner" : `${site}_desk`);
      assert.equal(entry.hocon, `./${site}.network.json`);
      assert.ok(entry.description?.trim());
      const names = network.tools.map((a) => a.name);
      assert.ok(names.includes(entry.front_man), `front_man ${entry.front_man} is not an agent`);
      assert.equal(new AgentNetwork(network, site).findFrontMan(), entry.front_man, "the runtime would start at another agent");
      assert.deepEqual(validateNetwork(new AgentNetwork(network, site)).errors, []);
      assert.equal(manifest.llm_router.mock, false);
      assert.ok(manifest.llm_router.base_url.startsWith("https://") || manifest.llm_router.base_url.startsWith(`${origins[env][site]}/`), manifest.llm_router.base_url);
      assert.equal(manifest.peer_policy.mode, "closed");
      assert.ok(Array.isArray(manifest.allowed_peers));
      assert.equal(manifest.actions.version, 1);
      for (const file of [manifest.actions.module, manifest.actions.bridge, "./bridge/bridge-actions.js"]) {
        assert.ok((await stat(siteFile(env, site, file))).isFile(), file);
      }
    });

    test(`${env} ${site}: agents are unique and described, and every tool resolves`, async () => {
      const { manifest, network } = await load(env, site);
      assert.ok(network.metadata?.description?.trim(), "network description");
      const names = network.tools.map((a) => a.name);
      assert.equal(new Set(names).size, names.length, `duplicate agent in ${names}`);
      const peers = manifest.allowed_peers.map((p) => new URL(p).origin);
      const agentTools = manifest.actions.agentTools;
      for (const tool of network.tools.filter((a) => a.toolbox)) {
        assert.equal(tool.toolbox, tool.name);
        assert.ok(tool.name.startsWith("website_") && agentTools.includes(tool.name.slice(8)), `toolbox ${tool.name}`);
      }
      for (const agent of agentsOf(network)) {
        assert.ok(agent.function?.description?.trim(), `${agent.name}: function description`);
        assert.ok(agent.instructions?.trim(), `${agent.name}: instructions`);
        for (const ref of agent.tools || []) {
          assert.equal(typeof ref, "string", `${agent.name}: tool ${JSON.stringify(ref)}`);
          if (names.includes(ref)) continue;
          if (ref.startsWith("website_")) {
            assert.ok(agentTools.includes(ref.slice(8)), `${agent.name}: ${ref} is not in actions.agentTools`);
          } else if (/^https?:/.test(ref)) {
            const url = new URL(ref);
            assert.ok(peers.includes(url.origin), `${agent.name}: ${ref} is not an allowed peer`);
            const peerName = url.pathname.split("/").filter(Boolean).pop();
            const peer = DOMES.concat(PLANNER).find((n) => origins[env][n] === url.origin);
            assert.equal(peerName, peer, `${agent.name}: ${ref} names a network that origin does not publish`);
          } else {
            assert.fail(`${agent.name}: tool ${ref} resolves to nothing`);
          }
        }
      }
    });

    test(`${env} ${site}: the network is data only`, async () => {
      const text = await readFile(siteFile(env, site, `${site}.network.json`), "utf8");
      const network = JSON.parse(text);
      assert.equal(network.coded_tools, undefined);
      for (const agent of network.tools) assert.equal(agent.class, undefined, `${agent.name} names a coded tool`);
      assert.doesNotMatch(text, /\$\{|(^|\n)\s*include\s|demo_mode/);
      const { manifest } = await load(env, site);
      assert.equal(manifest.coded_tools, undefined);
    });

    test(`${env} ${site}: no unfilled tokens, TODOs, placeholders or keys`, async () => {
      const problems = [];
      for (const file of await ownFiles(env, site)) {
        const text = await readFile(siteFile(env, site, file), "utf8");
        // The Dome Kit's template keeps its tokens open. join.test.mjs checks that they all get filled.
        if (file !== "kit/template.json" && /@@[A-Za-z_.]+@@/.test(text)) problems.push(`${file}: ${text.match(/@@[A-Za-z_.]+@@/)[0]}`);
        if (!file.startsWith("data/") && /\bTODO\b|\bFIXME\b|\[(placeholder|fill|insert|your )[^\]\n]*\]|lorem ipsum/i.test(text)) {
          problems.push(`${file}: ${text.match(/.{0,30}(\bTODO\b|\bFIXME\b|\[(placeholder|fill|insert|your )|lorem ipsum).{0,30}/i)[0]}`);
        }
        // Published agent files: also catch <site_name> and [anything] left from a template.
        if (/^(agent-manifest|links|agent-mcp|.*\.network)\.json$/.test(file)) {
          const left = text.match(/<[A-Za-z_ ]+>|"\s*\[[A-Za-z][^\]"]*\]/);
          if (left) problems.push(`${file}: ${left[0]}`);
        }
        for (const key of SecretScan.scan(text)) problems.push(`${file}: ${key.name} key ${key.masked}`);
      }
      assert.deepEqual(problems, []);
    });

    test(`${env} ${site}: _headers opens the public files, sets a CSP and lets the bridge be framed`, async () => {
      const headers = await readFile(siteFile(env, site, "_headers"), "utf8");
      const publicFiles = ["/agent-manifest.json", `/${site}.network.json`, "/links.json", "/agent-mcp.json",
        "/.well-known/nsdeploy.json", "/.well-known/nsdeploy-agent.json"];
      for (const file of publicFiles) {
        await stat(siteFile(env, site, `.${file}`));
        assert.equal(applyHeaders(headers, file)["access-control-allow-origin"], "*", file);
      }
      assert.equal(applyHeaders(headers, "/index.html")["access-control-allow-origin"], undefined);
      assert.equal(applyHeaders(headers, "/site-actions.js")["access-control-allow-origin"], undefined);
      const directives = (p) => Object.fromEntries(applyHeaders(headers, p)["content-security-policy"].split(";")
        .map((d) => d.trim().split(/\s+/)).map(([name, ...values]) => [name, values]));
      const page = directives("/index.html");
      assert.deepEqual(page["default-src"], ["'none'"]);
      assert.deepEqual(page["script-src"], ["'self'"]);
      assert.deepEqual(page["frame-ancestors"], ["'self'"]);
      assert.equal(directives("/bridge/action-bridge.html")["frame-ancestors"], undefined);
      assert.deepEqual(directives("/bridge/action-bridge.html")["script-src"], ["'self'"]);
      assert.equal(applyHeaders(headers, "/bridge/action-bridge.html")["x-frame-options"], undefined);
      const { manifest } = await load(env, site);
      for (const peer of manifest.allowed_peers) {
        assert.ok(page["connect-src"].includes(peer), `connect-src lacks ${peer}`);
        // Holovessel only gets requests. It may not open a frame in the page.
        assert.equal(page["frame-src"].includes(peer), peer !== HOLOVESSEL.origin, `frame-src and ${peer}`);
      }
      assert.ok(page["connect-src"].includes("https://api.open-meteo.com"));
      assert.ok(!page["connect-src"].includes("*"));
    });

    test(`${env} ${site}: links.json shape`, async () => {
      const links = await readJson(siteFile(env, site, "links.json"));
      assert.equal(links.version, 1);
      assert.ok(links.networks && typeof links.networks === "object" && !Array.isArray(links.networks));
      for (const [name, map] of Object.entries(links.networks)) {
        assert.equal(name, site);
        for (const url of Object.values(map)) assert.doesNotThrow(() => new URL(url), String(url));
      }
    });
  }
}

test("prod build names https peers only, the three domes and Holovessel", async () => {
  const { manifest, network } = await load("prod", PLANNER);
  assert.deepEqual([...manifest.allowed_peers].sort(), [...DOMES.map((d) => origins.prod[d]), HOLOVESSEL.origin].sort());
  const urls = network.tools.flatMap((a) => a.tools || []).filter((r) => /^https?:/.test(r));
  assert.deepEqual([...urls].sort(), DOMES.map((d) => `${origins.prod[d]}/${d}`).sort());
  for (const site of SITES) {
    for (const file of await ownFiles("prod", site)) {
      const text = await readFile(siteFile("prod", site, file), "utf8");
      assert.doesNotMatch(text, /http:\/\/(127\.0\.0\.1|localhost):840\d/, `${site}/${file} points at a local origin`);
    }
  }
});

test("planner manifest and agents are as section 5 sets them", async () => {
  const { manifest, network } = await load("local", PLANNER);
  const entry = manifest.networks[0];
  assert.equal(manifest.brand, "Still Dark");
  assert.ok(entry.tags.includes("agentified-website") && entry.tags.includes("astronomy"));
  assert.ok(entry.sample_queries.length >= 1);
  assert.equal(manifest.llm_router.base_url, `${origins.local[PLANNER]}/llm/v1`);
  assert.equal(manifest.llm_router.publisher_funded, true);
  assert.equal(manifest.llm_router.byok_router, "https://api.otari.ai/api/v1");
  assert.equal(manifest.theme.primary, "#1B1464");
  assert.equal(manifest.agent_mcp.front_man, "night_planner");
  assert.equal(manifest.agent_mcp.network, PLANNER);
  assert.equal(manifest.agent_mcp.available, false);
  assert.equal(manifest.deployment.mode, "static");
  assert.equal(manifest.deployment.browser_mock, false);
  assert.equal(manifest.actions.module, "./site-actions.js");
  assert.equal(manifest.actions.bridge, "./bridge/action-bridge.html");
  assert.deepEqual([...manifest.actions.agentTools].sort(), ["find_transits", "get_night_state", "get_transit", "second_opinion", "stitch_handover", "use_plan"]);
  assert.deepEqual(agentsOf(network).map((a) => a.name), ["night_planner", "handover_desk"]);
  const [front, desk] = agentsOf(network);
  assert.deepEqual([...front.tools].sort(), ["handover_desk", "website_find_transits", "website_get_night_state", "website_get_transit", "website_second_opinion", "website_use_plan"]);
  assert.deepEqual([...desk.tools].sort(), [...DOMES.map((d) => `${origins.local[d]}/${d}`), "website_get_transit", "website_stitch_handover"].sort());
  // The runtime would offer every tool of an MCP server, so no agent here lists one. The page's own action asks one fixed question.
  assert.ok(agentsOf(network).every((a) => a.tools.every((ref) => typeof ref === "string" && !ref.includes("/mcp"))));
  for (const agent of agentsOf(network)) {
    const parameters = agent.function.parameters;
    assert.deepEqual(parameters?.required, ["request"], `${agent.name} takes one required string, request`);
    assert.equal(parameters.properties.request.type, "string");
    assert.deepEqual(Object.keys(parameters.properties), ["request"]);
  }
  assert.equal(new AgentNetwork(network, PLANNER).config.tools[0].llm_config.model_name, "alibaba/qwen3.8-flash");
});

test("the page notices when the chat claims something that did not happen", async () => {
  const { AssistantMount } = await import(pathToFileURL(siteFile("local", PLANNER, "site.js")).href);
  const claim = (text, ...done) => AssistantMount.falseClaim(text, new Set(done));
  // The first one is what the free model really said.
  for (const text of ["I have put the handover for KELT-24 b (h-09in773) on the page as your plan.\n\nPlease note that this is only a plan; it does not move telescopes.",
    "The plan for KELT-24 b (h-09in773) has been put on the page.", "Done! The handover is now on the page.", "Your plan has been saved.", "I've set this as your plan."]) {
    assert.equal(claim(text), "use_plan", text);
    assert.equal(claim(text, "use_plan"), null, text);
  }
  for (const text of ["I have booked 23:40 to 05:26 UTC at Tenerife Dome.", "The time has been held as TD-7K2M9."]) {
    assert.equal(claim(text), "hold_time", text);
    assert.equal(claim(text, "hold_time"), null, text);
  }
  for (const text of ["Would you like me to put this plan on the page?", "I cannot put that plan on the page because there is no valid handover.", "If you want, I can add it to the page.",
    "No telescope is booked.", "The plan was not put on the page.", "Here is the handover plan for KELT-24 b. Coverage: 100%.", "Tenerife Dome: helped. Link on the page below.", ""]) {
    assert.equal(claim(text), null, text);
  }
  const events = (...list) => { for (const e of list) AssistantMount.remember(e); return [...AssistantMount.done]; };
  const result = (tool, preview) => ({ kind: "tool_result", tool, preview });
  assert.deepEqual(events({ kind: "run", phase: "start" }, result("website_use_plan", '{"status":"succeeded","result":{"ok":false,"reason":"x"}}'), result("website_use_plan", '{"status":"cancelled"}')), []);
  assert.deepEqual(events(result("website_use_plan", '{"status":"succeeded","result":{"ok":true')), ["use_plan"]);
  assert.deepEqual(events({ kind: "run", phase: "start" }), []);
});

test("each dome shares its three actions", async () => {
  for (const dome of DOMES) {
    const { manifest, network } = await load("local", dome);
    assert.deepEqual([...manifest.actions.agentTools].sort(), ["check_window", "get_dome", "hold_time"]);
    assert.equal(agentsOf(network).length, 1);
  }
});

// Malformed networks.
const agent = (name, tools) => ({ name, function: { description: "d" }, instructions: "i", ...(tools ? { tools } : {}) });
const errorsOf = (tools) => validateNetwork(new AgentNetwork({ tools }, "bad")).errors;

test("the runtime rejects a missing reference and an empty network", () => {
  assert.match(errorsOf([agent("a", ["nobody"])]).join(" "), /missing tool 'nobody'/);
  assert.match(errorsOf([]).join(" "), /must not be empty/);
});

// The specification (3.1) says duplicate names must be rejected. The pinned runtime does not
// check, so the page wraps its private _compile. If an update adds the check, drop the wrapper.
test("a partner network with a duplicate agent name is refused", async () => {
  assert.deepEqual(errorsOf([agent("a", ["b"]), agent("b"), agent("b")]), [], "the runtime now checks this itself");
  assert.equal(typeof Engine.prototype._compile, "function");
  const { AssistantMount } = await import(pathToFileURL(siteFile("local", PLANNER, "site.js")).href);
  const engineFor = (tools) => ({ _compile: async () => ({ network: new AgentNetwork({ tools }, "peer") }) });
  const good = engineFor([agent("a", ["b"]), agent("b")]);
  AssistantMount.refuseTwins(good);
  assert.equal((await good._compile()).network.name, "peer");
  const bad = engineFor([agent("a", ["b"]), agent("b"), agent("b")]);
  AssistantMount.refuseTwins(bad);
  await assert.rejects(bad._compile(), /same name/);
});

test("a busy free model leads to an offer that says what NVIDIA keeps", async () => {
  const { AssistantMount } = await import(pathToFileURL(siteFile("local", PLANNER, "site.js")).href);
  const { ProviderHttpError } = await import(pathToFileURL(siteFile("local", PLANNER, "runtime/provider-http-error.js")).href);
  const { OpenRouterConnect } = await import(pathToFileURL(siteFile("local", PLANNER, "runtime/openrouter-connect.js")).href);
  const failed = (status, message, base = OpenRouterConnect.ROUTER) => ({ kind: "run", phase: "end", status: "error", error: ProviderHttpError.fromReply(status, JSON.stringify({ error: { message } }), base).message });
  const usual = OpenRouterConnect.MODEL, busy = failed(429, "Provider returned error");
  const advice = AssistantMount.busyAdvice(busy, usual);
  assert.equal(advice.offer, true);
  assert.match(advice.text, /NVIDIA logs what is sent there, including this page's results/);
  assert.equal(AssistantMount.busyAdvice({ ...busy, kind: "remote_call" }, usual).offer, true, "a dome's own model call can be turned away");
  assert.equal(AssistantMount.busyAdvice(failed(503, "x"), usual).offer, true);
  // The spare model shares the daily allowance, so it is not offered then, nor when it is the busy one.
  const spent = AssistantMount.busyAdvice(failed(429, "Rate limit exceeded: free-models-per-day."), usual);
  assert.equal(spent.offer, false);
  assert.match(spent.text, /used up/);
  const fast = AssistantMount.busyAdvice(failed(429, "Rate limit exceeded: free-models-per-min."), usual);
  assert.equal(fast.offer, false, "a limit on every free model must not send anyone to another one");
  assert.match(fast.text, /per minute/);
  assert.match(AssistantMount.busyAdvice(failed(404, "No endpoints found"), AssistantMount.SPARE.model).text, /privacy settings/);
  assert.equal(AssistantMount.busyAdvice(failed(404, "x"), usual), null);
  assert.match(AssistantMount.problemIn({ kind: "run", phase: "end", answerPreview: "" }), /sent no answer/);
  assert.equal(AssistantMount.problemIn({ kind: "run", phase: "end", answerPreview: "Hello" }), null);
  assert.equal(AssistantMount.busyAdvice(busy, AssistantMount.SPARE.model).offer, false);
  // Someone who pays for a model, or uses another provider, is not sent to a free one.
  assert.equal(AssistantMount.busyAdvice(busy, "z-ai/glm-5.3"), null);
  assert.equal(AssistantMount.busyAdvice(failed(429, "x", "https://api.otari.ai/v1"), usual), null);
  assert.equal(AssistantMount.busyAdvice(failed(401, "x"), usual), null);
  assert.ok(AssistantMount.SPARE.model.endsWith(":free"));
});

test("the build refuses a manifest whose front_man is not the front agent", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "still-dark-bad-"));
  try {
    await cp(path.join(dist.local, "tenerife_dome"), dir, { recursive: true });
    await writeFile(path.join(dir, "package.json"), '{ "type": "module" }\n');
    const builder = path.join(ROOT, "vendor/agentic-web/skills/agentify-website/scripts/build_network.mjs");
    const args = [builder, path.join(dir, "tenerife_dome.hocon"), "--manifest", path.join(dir, "agent-manifest.json"), "--check"];
    await run(process.execPath, args); // the untouched copy passes
    const manifest = await readJson(dir, "agent-manifest.json");
    manifest.networks[0].front_man = "nobody";
    await writeFile(path.join(dir, "agent-manifest.json"), JSON.stringify(manifest));
    await assert.rejects(run(process.execPath, args), (error) => /front_man is "nobody"/.test(error.stdout + error.stderr));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
