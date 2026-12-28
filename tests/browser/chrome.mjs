// A small driver for the installed Chrome, over its debugging protocol. No packages.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const PLACES = [
  process.env.CHROME_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser",
];
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class Page {
  constructor(browser, sessionId, targetId) { Object.assign(this, { browser, sessionId, targetId, errors: [], requests: [] }); }
  send(method, params) { return this.browser.send(method, params, this.sessionId); }
  async eval(code) {
    const { result, exceptionDetails } = await this.send("Runtime.evaluate", { expression: code, awaitPromise: true, returnByValue: true, userGesture: true });
    if (exceptionDetails) throw new Error(`${exceptionDetails.exception?.description || exceptionDetails.text}\nin: ${code}`);
    return result.value;
  }
  async until(code, what = code, ms = 30000) {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) {
      const value = await this.eval(code).catch(() => null);
      if (value) return value;
    }
    throw new Error(`Waited ${ms / 1000} s for ${what}`);
  }
  /** Press the first visible element that matches a selector and, if given, contains some text. */
  async click(selector, text = "") {
    const at = await this.until(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.textContent.includes(${JSON.stringify(text)}) && e.offsetParent !== null || e.closest("dialog[open]") && e.textContent.includes(${JSON.stringify(text)}));
      if (!el) return null; el.scrollIntoView({ block: "center", behavior: "instant" }); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`, `${selector} "${text}"`);
    for (const type of ["mousePressed", "mouseReleased"]) await this.send("Input.dispatchMouseEvent", { type, ...at, button: "left", clickCount: 1 });
  }
  async type(selector, text) {
    await this.eval(`document.querySelector(${JSON.stringify(selector)}).focus()`);
    await this.send("Input.insertText", { text });
  }
  async shot(file, full = false) {
    const { data } = await this.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: full });
    await writeFile(file, Buffer.from(data, "base64"));
  }
}

export class Chrome {
  static async start({ width = 1440, height = 900 } = {}) {
    const binary = PLACES.find((p) => p && existsSync(p));
    if (!binary) throw new Error("Chrome was not found. Set CHROME_PATH.");
    const chrome = new Chrome();
    chrome.profile = await mkdtemp(path.join(os.tmpdir(), "still-dark-chrome-"));
    chrome.process = spawn(binary, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${chrome.profile}`, "--no-first-run", "--disable-background-networking", `--window-size=${width},${height}`, "about:blank"], { stdio: "ignore" });
    let port;
    for (let i = 0; i < 100 && !port; i += 1) {
      await sleep(100);
      port = await readFile(path.join(chrome.profile, "DevToolsActivePort"), "utf8").catch(() => null);
    }
    const [number, address] = port.trim().split(/\r?\n/);
    chrome.socket = new WebSocket(`ws://127.0.0.1:${number}${address}`);
    chrome.waiting = new Map();
    chrome.pages = new Map();
    chrome.handlers = [];
    chrome.next = 0;
    chrome.socket.onmessage = ({ data }) => chrome.receive(JSON.parse(data));
    await new Promise((resolve, reject) => { chrome.socket.onopen = resolve; chrome.socket.onerror = reject; });
    await chrome.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
    await chrome.send("Target.setDiscoverTargets", { discover: true });
    return chrome;
  }
  send(method, params = {}, sessionId) {
    const id = ++this.next;
    return new Promise((resolve, reject) => {
      // Without a limit, one lost answer would stop the whole run without a word.
      const late = setTimeout(() => { this.waiting.delete(id); reject(new Error(`Chrome did not answer ${method} in 60 s`)); }, 60000);
      const settle = (done) => (value) => { clearTimeout(late); done(value); };
      this.waiting.set(id, { resolve: settle(resolve), reject: settle(reject) });
      this.socket.send(JSON.stringify({ id, method, params, sessionId }));
    });
  }
  receive({ id, result, error, method, params, sessionId }) {
    if (id) {
      if (!this.waiting.has(id)) return;
      const { resolve, reject } = this.waiting.get(id);
      this.waiting.delete(id);
      return error ? reject(new Error(error.message)) : resolve(result);
    }
    const page = this.pages.get(sessionId);
    if (method === "Target.attachedToTarget") this.attach(params).catch(() => {});
    else if (method === "Runtime.exceptionThrown") page?.errors.push(params.exceptionDetails.exception?.description || params.exceptionDetails.text);
    else if (method === "Log.entryAdded" && params.entry.level === "error") page?.errors.push(`${params.entry.text} ${params.entry.url || ""}`);
    else if (method === "Fetch.requestPaused") this.answer(page, sessionId, params).catch(() => {});
  }
  async attach({ sessionId, targetInfo }) {
    const page = new Page(this, sessionId, targetInfo.targetId);
    page.isWindow = targetInfo.type === "page";
    page.opened = Boolean(targetInfo.openerId);
    this.pages.set(sessionId, page);
    await Promise.all([
      ["Runtime.enable"], ["Log.enable"], ["Fetch.enable", { patterns: [{ urlPattern: "*" }] }],
      ["Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }],
    ].map(([m, p]) => this.send(m, p, sessionId).catch(() => {})));
    await this.send("Runtime.runIfWaitingForDebugger", {}, sessionId).catch(() => {});
    page.ready = true;
  }
  /** `handlers` may answer a request: (request) => null | { status, headers, body }. */
  async answer(page, sessionId, { requestId, request }) {
    this.log?.(request);
    for (const handler of this.handlers) {
      const given = await handler(request);
      if (!given) continue;
      const headers = Object.entries({ "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", ...given.headers }).map(([name, value]) => ({ name, value }));
      return this.send("Fetch.fulfillRequest", { requestId, responseCode: given.status || 200, responseHeaders: headers, body: Buffer.from(given.body || "").toString("base64") }, sessionId);
    }
    return this.send("Fetch.continueRequest", { requestId }, sessionId);
  }
  async open(url) {
    const { targetId } = await this.send("Target.createTarget", { url: "about:blank" });
    const page = await this.page((p) => p.targetId === targetId);
    await page.send("Page.enable");
    await page.send("Page.navigate", { url });
    return page;
  }
  /** Wait for a page that a test describes, such as a window the site opened. */
  async page(test, ms = 20000) {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) {
      const found = [...this.pages.values()].find((p) => p.ready && test(p));
      if (found) return found;
    }
    throw new Error("The page or window did not open.");
  }
  async stop() {
    // The browser may close before it answers.
    await Promise.race([this.send("Browser.close").catch(() => {}), sleep(2000)]);
    await new Promise((resolve) => { if (this.process.exitCode !== null) resolve(); else { this.process.once("exit", resolve); setTimeout(resolve, 5000); } });
    await rm(this.profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {});
  }
}
