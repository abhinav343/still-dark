// What must not be in our own code (ARCHITECTURE.md section 8).
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { SecretScan } from "../vendor/agentic-web/conformance/secret_scan.mjs";
import { ROOT, readJson } from "./helpers/build.mjs";

async function filesUnder(folder) {
  const entries = await readdir(path.join(ROOT, folder), { recursive: true, withFileTypes: true });
  return entries.filter((e) => e.isFile() && /\.(js|mjs|html|json|css|hocon|svg|txt)$/.test(e.name)).map((e) => path.join(e.parentPath, e.name));
}
const files = [...await filesUnder("src"), ...await filesUnder("kit"), ...await filesUnder("config")];
const code = files.filter((f) => /\.(js|mjs|html)$/.test(f));

const BANNED = [
  ["eval", /(?<![\w$.])eval\s*\(/],
  ["new Function", /(?<![\w$])(new\s+)?Function\s*\(/],
  ["document.write", /document\s*\.\s*write(ln)?\s*\(/],
  ["innerHTML or outerHTML", /\.\s*(inner|outer)HTML\b|\[\s*["'`](inner|outer)HTML["'`]\s*\]/],
  ["insertAdjacentHTML", /insertAdjacentHTML\s*\(/],
];

test("our code has no eval, Function, document.write or HTML string sinks", async () => {
  assert.ok(code.length > 0, "found no code under src/ and kit/");
  const found = [];
  for (const file of code) {
    const lines = (await readFile(file, "utf8")).split(/\r?\n/);
    lines.forEach((line, i) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) return; // comment lines may name what is banned
      for (const [name, pattern] of BANNED) if (pattern.test(line)) found.push(`${path.relative(ROOT, file)}:${i + 1} ${name}: ${line.trim().slice(0, 100)}`);
    });
  }
  assert.deepEqual(found, []);
});

test("config/origins.json uses http only for loopback, and only locally", async () => {
  const origins = await readJson(ROOT, "config/origins.json");
  for (const value of Object.values(origins.prod)) assert.equal(new URL(value).protocol, "https:", value);
  for (const value of Object.values(origins.local)) {
    const url = new URL(value);
    assert.ok(url.protocol === "https:" || ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname), value);
  }
});

test("no API-key-like string in our sources", async () => {
  const found = [];
  for (const file of [...files, path.join(ROOT, "package.json")]) {
    for (const key of SecretScan.scan(await readFile(file, "utf8"))) found.push(`${path.relative(ROOT, file)}: ${key.name} ${key.masked}`);
  }
  assert.deepEqual(found, []);
});

test("the runtime keeps the key out of cookies on a public address", async () => {
  const { canUseByokCookie } = await import("../vendor/agentic-web/skills/agentify-website/runtime/byok.js");
  const before = globalThis.location;
  try {
    for (const [hostname, allowed] of [["still-dark.pages.dev", false], ["localhost.example.com", false], ["127.0.0.1", true]]) {
      globalThis.location = { hostname };
      assert.equal(canUseByokCookie(), allowed, hostname);
    }
  } finally { globalThis.location = before; }
});
