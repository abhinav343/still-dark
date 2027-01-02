// Serve the built sites on their local origins, with the headers the real host sends.
// Usage: node scripts/serve.mjs            (stop with Ctrl+C)
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { applyHeaders } from "./headers.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml",
  ".png": "image/png", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8", ".hocon": "text/plain; charset=utf-8",
};

/** Start one site. Resolves with { server, origin }. `onRequest` sees each request, for tests. */
export async function serveSite(folder, origin, onRequest = () => {}) {
  const root = path.resolve(folder);
  const rules = await readFile(path.join(root, "_headers"), "utf8");
  const { port } = new URL(origin);
  const server = createServer(async (request, response) => {
    onRequest(request);
    const send = (status, headers, body) => {
      response.writeHead(status, { "Cache-Control": "no-store", ...headers });
      response.end(request.method === "HEAD" ? undefined : body);
    };
    if (request.method === "POST" && request.url.startsWith("/llm/")) return send(503, { "Content-Type": "text/plain; charset=utf-8" }, "The free chat works on the published site, not on this local copy. Add your own key in \"AI model settings and key\".");
    if (request.method !== "GET" && request.method !== "HEAD") return send(405, { Allow: "GET, HEAD" }, "Method not allowed");
    let urlPath;
    try { urlPath = decodeURIComponent(new URL(request.url, origin).pathname); } catch { return send(400, {}, "Bad request"); }
    const file = path.resolve(root, `.${urlPath.endsWith("/") ? `${urlPath}index.html` : urlPath}`);
    if (!file.startsWith(root + path.sep) || urlPath.includes("\0") || /^_/.test(path.basename(file))) return send(404, {}, "Not found");
    try {
      const body = await readFile(file);
      return send(200, { ...applyHeaders(rules, urlPath), "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" }, body);
    } catch {
      const page = await readFile(path.join(root, "404.html")).catch(() => "Not found");
      return send(404, { ...applyHeaders(rules, urlPath), "Content-Type": TYPES[".html"] }, page);
    }
  });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(Number(port), "127.0.0.1", resolve); });
  return { server, origin };
}

/** Start every built site. */
export async function serveAll(onRequest) {
  const origins = JSON.parse(await readFile(path.join(ROOT, "config/origins.json"), "utf8")).local;
  return Promise.all(Object.entries(origins).map(([network, origin]) =>
    serveSite(path.join(ROOT, "dist", network), origin, onRequest && ((request) => onRequest(network, request)))));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const { origin } of await serveAll()) console.log(`Open ${origin}/`);
}
