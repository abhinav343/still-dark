// The _headers file each site is hosted with (Cloudflare Pages and Netlify format).

// The model providers the settings panel offers, and the weather service.
const MODEL_ROUTERS = [
  "https://api.otari.ai", "https://eu.api.otari.ai", "https://openrouter.ai", "https://api.openai.com",
  "https://api.anthropic.com", "https://generativelanguage.googleapis.com", "https://api.groq.com",
];
const WEATHER = "https://api.open-meteo.com";

// What a dome's bridge loads before it can answer. The files import each other several levels
// deep, so a browser would find them one round trip at a time. Named here, they load together.
const BRIDGE_FILES = [
  "runtime/action-bridge.js", "runtime/action-transport.js", "runtime/actions.js", "runtime/form-actions.js",
  "runtime/discovered-actions.js", "runtime/web-crypto.js", "runtime/trusted-types.js", "bridge/bridge-actions.js",
  "action-specs.js", "dome-logic.js", "weather.js", "sky/index.js", "sky/bodies.js", "sky/time.js",
];

/**
 * Return the text of _headers for one site. `partners` are the origins it may contact,
 * and `services` the ones it only sends requests to, without a frame.
 * `sharesActions` is true for a dome, which answers other sites through its bridge.
 */
export function headersFor({ network, partners = [], services = [], sharesActions = false }) {
  // agentify-website is the runtime's own policy, the only code that may write HTML text.
  const common = [
    "default-src 'none'", "script-src 'self'", "img-src 'self' data:", "font-src 'self'", "base-uri 'none'",
    "form-action 'none'", "require-trusted-types-for 'script'", "trusted-types agentify-website",
  ];
  const page = [
    ...common,
    "style-src 'self' 'unsafe-inline'",
    `connect-src ${["'self'", WEATHER, ...MODEL_ROUTERS, ...partners, ...services].join(" ")}`,
    `frame-src ${partners.length ? partners.join(" ") : "'none'"}`,
    "worker-src 'self'",
    "frame-ancestors 'self'",
  ].join("; ");
  // Other agent sites load the bridge in a hidden frame, so any site may frame it. It never
  // talks to a model.
  const bridge = [...common, "style-src 'self'", `connect-src 'self' ${WEATHER}`].join("; ");
  const publicFiles = [
    "/agent-manifest.json", `/${network}.network.json`, "/links.json", "/agent-mcp.json",
    "/.well-known/nsdeploy.json", "/.well-known/nsdeploy-agent.json",
  ];
  return [
    "/*",
    `  Content-Security-Policy: ${page}`,
    "  X-Content-Type-Options: nosniff",
    "  Referrer-Policy: no-referrer",
    "  Permissions-Policy: camera=(), geolocation=(), microphone=()",
    // A hold opens a dome's window, which must keep its link to this page.
    "  Cross-Origin-Opener-Policy: same-origin-allow-popups",
    "/bridge/*",
    "  ! Content-Security-Policy",
    `  Content-Security-Policy: ${bridge}`,
    "  ! Cross-Origin-Opener-Policy",
    // Some hosts drop the .html from the address.
    ...(sharesActions ? ["/bridge/action-bridge", "/bridge/action-bridge.html"].flatMap((file) =>
      [file, `  Link: ${BRIDGE_FILES.map((f) => `</${f}>; rel=modulepreload`).join(", ")}`]) : []),
    "/runtime/sandbox-worker.js",
    "  ! Content-Security-Policy",
    "  Content-Security-Policy: default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'",
    ...publicFiles.flatMap((file) => [file, "  Access-Control-Allow-Origin: *"]),
    "",
  ].join("\n");
}

/** Work out the headers for one path from _headers text, as the host does. */
export function applyHeaders(text, urlPath) {
  const found = new Map();
  let active = false;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    if (!/^\s/.test(line)) {
      const rule = line.trim();
      active = rule.endsWith("*") ? urlPath.startsWith(rule.slice(0, -1)) : urlPath === rule;
    } else if (active && line.trim().startsWith("! ")) {
      found.delete(line.trim().slice(2).toLowerCase());
    } else if (active) {
      const at = line.indexOf(":");
      const name = line.slice(0, at).trim().toLowerCase();
      const value = line.slice(at + 1).trim();
      found.set(name, found.has(name) ? `${found.get(name)}, ${value}` : value);
    }
  }
  return Object.fromEntries(found);
}
