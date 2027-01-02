// An observatory's settings: the checks, and how they go into the Dome Kit's template. The
// command-line kit and the form on the planner's page both use this, so both make the same site.
import { parseDate } from "../sky/index.js";

/* ---------- checking the settings ---------- */

const number = (low, high) => (v) => (typeof v === "number" && v >= low && v <= high ? null : `must be a number from ${low} to ${high}`);
// These go into a page and into an agent's instructions, so only plain writing is allowed.
const words = (max) => (v) => (typeof v === "string" && v === v.trim() && v.length >= 1 && v.length <= max && /^[\p{L}\p{M}\p{N} .,'’&()\/-]+$/u.test(v)
  ? null : `must be 1 to ${max} characters: letters, digits, spaces and . , ' & ( ) / -`);

function listOf(max, check) {
  return (v) => {
    if (!Array.isArray(v) || v.length > max) return `must be a list of up to ${max} entries`;
    if (new Set(v).size !== v.length) return "has the same entry twice";
    const bad = v.map(check).findIndex(Boolean);
    return bad < 0 ? null : `entry ${bad + 1} ${check(v[bad])}`;
  };
}

function originProblem(value) {
  let url = null;
  try { url = new URL(value); } catch { /* handled below */ }
  const local = url && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (typeof value === "string" && url?.origin === value && (url.protocol === "https:" || (local && url.protocol === "http:"))) return null;
  return "must be a site's exact origin, such as https://example.org, with no path and no * (http only for localhost)";
}

// Every field, with its check. `optional` gives the value used when it is left out.
const FIELDS = {
  network: { check: (v) => (typeof v === "string" && /^[a-z][a-z0-9]*(_[a-z0-9]+)*$/.test(v) && v.length >= 3 && v.length <= 40 ? null : "must be 3 to 40 lower-case letters, digits and single underscores, starting with a letter") },
  label: { check: words(60) },
  demo: { check: (v) => (typeof v === "boolean" ? null : "must be true or false: true if the telescope is not real") },
  area: { check: words(80) },
  latDeg: { check: number(-90, 90) },
  lonDeg: { check: number(-180, 180) },
  minAltDeg: { check: number(0, 80) },
  maxSunAltDeg: { check: number(-18, -6) },
  apertureCm: { check: number(1, 1100) },
  faintestVmag: { check: number(1, 25) },
  minDepthPct: { check: number(0.001, 50) },
  closedNights: { optional: [], check: listOf(366, (v) => (Number.isNaN(parseDate(v)) ? "must be a real date such as 2027-01-20" : null)) },
  holdCallers: { optional: [], check: listOf(50, originProblem) },
};

/** Every problem with a settings object, as { field, text }. */
export function settingsProblems(config) {
  const problems = [];
  for (const key of Object.keys(config)) if (!Object.hasOwn(FIELDS, key)) problems.push({ field: key, text: `is not a setting. The settings are ${Object.keys(FIELDS).join(", ")}.` });
  for (const [field, { check, optional }] of Object.entries(FIELDS)) {
    if (!Object.hasOwn(config, field)) {
      if (optional === undefined) problems.push({ field, text: "is missing" });
      continue;
    }
    const text = check(config[field]);
    if (text) problems.push({ field, text });
  }
  return problems;
}

/** List every problem with a settings object. An empty list means it can be used. */
export function configProblems(config) {
  if (config === null || typeof config !== "object" || Array.isArray(config)) return ["The settings must be one JSON object."];
  return settingsProblems(config).map(({ field, text }) => `${field}: ${text}`);
}

/** The settings in their usual order, with the optional ones filled in. */
export const fullSettings = (config) => Object.fromEntries(Object.entries(FIELDS).map(([key, { optional }]) => [key, config[key] ?? optional]));
export const settingsText = (dome) => `${JSON.stringify(dome, null, 2)}\n`;

/** A network name made from the observatory's name. Names in other scripts get a plain one. */
export function networkNameFor(label) {
  const plain = String(label).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^[^a-z]+/, "").slice(0, 40).replace(/_+$/, "");
  return plain.length >= 3 ? plain : "my_observatory";
}

/* ---------- filling in the template ---------- */

const escapeHtml = (text) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
// In code and data files a token always stands inside double quotes or a comment.
const escapeQuoted = (text) => JSON.stringify(text).slice(1, -1);

/** The values behind @@dome.<field>@@: every setting, and two worked out from them. */
export function tokensOf(dome) {
  const values = Object.fromEntries(Object.entries(dome).map(([key, value]) => [key, Array.isArray(value) ? value.join(", ") : String(value)]));
  return {
    ...values,
    desk: `${dome.network}_desk`,
    demoNote: dome.demo ? " This is a demonstration: the place, the sky and the weather are real, but the telescope and its bookings are not. Say so whenever you offer or hold time." : "",
  };
}

/** Put the values into one file's text. `strict` refuses a token that has no value. */
export function fillText(file, text, values, strict = true) {
  const escape = /\.(html|svg)$/.test(file) ? escapeHtml : escapeQuoted;
  return text.replace(/@@dome\.([A-Za-z]+)@@/g, (token, key) => {
    if (Object.hasOwn(values, key)) return escape(values[key]);
    if (strict) throw new Error(`Unknown token ${token} in ${file}`);
    return token;
  });
}

/** Stands for the network's name in the ready-built template, where a token would not be a legal name. */
export const NAME_STANDIN = "dome_network_name";
