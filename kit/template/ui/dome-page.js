// The dome's own page: tonight's sky, a check by hand, and the times held in this browser.
import { checkWindow, holds } from "./dome-logic.js";
import { observable, sunAltitude } from "./sky/index.js";
import { cloudCover } from "./weather.js";

const MIN = 60000;
const HOUR = 60 * MIN;
const $ = (id) => document.getElementById(id);

function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === "style") for (const [name, v] of Object.entries(value)) node.style.setProperty(name, v);
    else node.setAttribute(key, value);
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

const format = (options) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", hourCycle: "h23", ...options });
const clock = format({ hour: "2-digit", minute: "2-digit" });
const date = format({ weekday: "short", day: "numeric", month: "short" });
const time = (t) => clock.format(t);
const day = (t) => date.format(t).replace(",", "");
const sentence = (text) => {
  const clean = String(text ?? "").trim();
  return clean ? clean[0].toUpperCase() + clean.slice(1) + (/[.?]$/.test(clean) ? "" : ".") : "";
};
const lasting = (minutes) => `${Math.floor(minutes / 60)} h ${Math.round(minutes % 60)} min`;

/** Clock time by the Sun at the dome, to the nearest half hour of longitude. */
const localTime = (dome, t) => time(t + Math.round((dome.lonDeg / 15) * 2) * 30 * MIN);

/* ---------- tonight ---------- */

/** Local noon before the night that is on now. After 8 in the morning there, before the next one. */
function noonBefore(dome, now) {
  const shift = (dome.lonDeg / 15) * HOUR;
  const day = 24 * HOUR;
  return Math.floor((now + shift - 8 * HOUR) / day) * day + 12 * HOUR - shift;
}

/** Runs of day, twilight and dark between two times. */
function skyRuns(dome, from, to) {
  const kind = (t) => {
    const alt = sunAltitude(t, dome.latDeg, dome.lonDeg);
    return alt <= dome.maxSunAltDeg ? "night" : alt < 0 ? "dusk" : "day";
  };
  const runs = [];
  for (let t = from; t < to; t += MIN) {
    const now = kind(t);
    if (runs.at(-1)?.kind === now) runs.at(-1).end = t + MIN;
    else runs.push({ kind: now, start: t, end: t + MIN });
  }
  return runs;
}

async function drawTonight(dome) {
  const from = noonBefore(dome, Date.now());
  const to = from + 24 * HOUR;
  const runs = skyRuns(dome, from, to);
  const dark = runs.filter((r) => r.kind === "night");
  const place = (start, end) => ({ "--from": `${((start - from) / (to - from)) * 100}%`, "--size": `${((end - start) / (to - from)) * 100}%` });
  const strip = $("tonight-strip");
  strip.replaceChildren(...runs.map((r) => h("i", { class: `s-${r.kind}`, style: place(r.start, r.end) })));
  for (let t = Math.ceil(from / (3 * HOUR)) * 3 * HOUR; t < to; t += 3 * HOUR) strip.append(h("span", { class: "tick", style: place(t, t) }, time(t)));
  if (Date.now() >= from && Date.now() < to) strip.append(h("i", { class: "now", style: place(Date.now(), Date.now()) }, h("b", {}, "Now")));
  const closed = (dome.closedNights || []).includes(new Date(from + (dome.lonDeg / 15) * HOUR).toISOString().slice(0, 10));
  if (!dark.length) {
    $("tonight-line").textContent = "It does not get dark enough here tonight.";
    $("tonight-cloud").textContent = "";
    return;
  }
  const night = { start: dark[0].start, end: dark.at(-1).end };
  $("tonight-line").textContent = `${closed ? "Closed tonight. The sky is dark" : "Dark"} from ${time(night.start)} to ${time(night.end)} UTC, ${lasting((night.end - night.start) / MIN)}.`;
  $("tonight-cloud").textContent = "Loading the cloud forecast.";
  const third = (night.end - night.start) / 3;
  const parts = await Promise.all([0, 1, 2].map(async (i) => {
    const part = { start: night.start + i * third, end: night.start + (i + 1) * third };
    return { ...part, ...(await cloudCover({ latDeg: dome.latDeg, lonDeg: dome.lonDeg, startMs: part.start, endMs: part.end })) };
  }));
  const known = parts.filter((p) => p.pct !== null);
  if (!known.length) {
    $("tonight-cloud").textContent = `${sentence(parts[0].reason || "Cloud unknown")} The dark hours still hold.`;
    return;
  }
  for (const p of known) strip.append(h("em", { style: { ...place(p.start, p.end), "--cloud": String(p.pct / 100) } }, h("b", {}, `${Math.round(p.pct)}%`)));
  const words = ["early", "in the middle", "late"];
  $("tonight-cloud").textContent = `Cloud: ${parts.map((p, i) => `${p.pct === null ? "unknown" : `${Math.round(p.pct)}%`} ${words[i]}`).join(", ")}. The white blocks show how much of the sky is covered. Midnight there is about ${time(from + 12 * HOUR)} UTC.`;
}

/* ---------- check a window by hand ---------- */

/** Start the form with a window that makes sense here: a star that is up in the middle of tonight. */
function prefill(dome) {
  const form = $("check-form").elements;
  const middle = noonBefore(dome, Date.now()) + 12 * HOUR;
  const start = Math.round((middle - 90 * MIN) / (5 * MIN)) * 5 * MIN;
  const stamp = (t) => new Date(t).toISOString().slice(0, 16);
  form.namedItem("start").value = stamp(start);
  form.namedItem("end").value = stamp(start + 3 * HOUR);
  form.namedItem("decDeg").value = String(Math.round(dome.latDeg / 2));
  // The right ascension that stays up longest during those three hours.
  let best = { ra: 0, minutes: -1 };
  for (let ra = 0; ra < 360; ra += 15) {
    const seen = observable({ startMs: start, endMs: start + 3 * HOUR, raDeg: ra, decDeg: Math.round(dome.latDeg / 2), site: dome, stepMs: 10 * MIN });
    const minutes = seen.reduce((sum, s) => sum + s.endMs - s.startMs, 0);
    if (minutes > best.minutes) best = { ra, minutes };
  }
  form.namedItem("raDeg").value = String(best.ra);
}

function showError(text, field) {
  const box = $("check-error");
  box.textContent = text;
  box.hidden = !text;
  for (const input of $("check-form").querySelectorAll("[aria-invalid]")) input.removeAttribute("aria-invalid");
  const input = field && $("check-form").elements.namedItem(field);
  if (input) {
    input.setAttribute("aria-invalid", "true");
    input.setAttribute("aria-describedby", "check-error");
    input.focus();
  }
}

function answerView(dome, answer) {
  const segments = answer.segments || [];
  const parts = segments.map((s) => `${time(Date.parse(s.start))} to ${time(Date.parse(s.end))}`);
  return [
    h("p", { class: "verdict" }, answer.canHelp ? "Yes." : "No."),
    segments.length ? h("p", { class: "big-line" }, `${parts.join(" and ")} UTC.`) : null,
    segments.length ? h("p", {}, `That starts at about ${localTime(dome, Date.parse(segments[0].start))} by the Sun at the dome.`) : null,
    [answer.reasons].flat().filter(Boolean).map((r) => h("p", {}, sentence(r))),
    answer.canHelp ? h("p", {}, answer.cloudPct === null || answer.cloudPct === undefined
      ? `${sentence(answer.weatherNote || "Cloud unknown")} The sky geometry still holds.`
      : `Cloud ${Math.round(answer.cloudPct)}% expected. Forecast: ${answer.weatherSource}.`) : null,
  ].flat().filter(Boolean);
}

async function check(dome, event) {
  event.preventDefault();
  showError("");
  const form = event.currentTarget.elements;
  const args = {};
  for (const name of ["raDeg", "decDeg", "vmag", "depthPct"]) {
    const { value } = form.namedItem(name);
    if (value.trim() === "" || !Number.isFinite(Number(value))) return showError("Fill in this field with a number.", name);
    args[name] = Number(value);
  }
  for (const name of ["start", "end"]) {
    const { value } = form.namedItem(name);
    if (!value) return showError("Give a date and a time.", name);
    args[name] = `${value.slice(0, 16)}Z`;
  }
  const box = $("check-answer");
  box.replaceChildren(h("p", { class: "big-line" }, "Checking the sky and the forecast."));
  try {
    const answer = await checkWindow(dome, args);
    if (answer.ok === false) {
      box.replaceChildren(h("p", {}, "The answer appears here."));
      return showError(sentence(answer.reason), answer.field);
    }
    box.replaceChildren(...answerView(dome, answer));
  } catch (error) {
    console.error(error);
    box.replaceChildren(h("p", {}, "The check stopped with an error. Look at the numbers and try again."));
  }
  return undefined;
}

/* ---------- held times ---------- */

function drawHolds() {
  const list = holds.list();
  $("held-list").replaceChildren(list.length
    ? h("ul", { class: "holds" }, list.map((hold) => {
      const [start, end] = [Date.parse(hold.start), Date.parse(hold.end)];
      return h("li", {}, h("strong", {}, hold.reference), h("span", {}, `${day(start)}, ${time(start)} to ${time(end)} UTC`), h("span", {}, `RA ${hold.raDeg}, Dec ${hold.decDeg}`), h("span", {}, hold.contact ? `For ${hold.contact}` : "No contact name"));
    }))
    : h("p", { class: "big-line" }, "No time is held. When another site asks for time, a window opens here for you to decide."));
}

/** Dates such as "13 Jan, 26 Jan 2027", with each year said once. */
function closedText(dates) {
  const short = format({ day: "numeric", month: "short" });
  return dates.map((d, i) => `${short.format(Date.parse(d))}${d.slice(0, 4) === dates[i + 1]?.slice(0, 4) ? "" : ` ${d.slice(0, 4)}`}`).join(", ");
}

async function start() {
  const response = await fetch(new URL("./dome.json", import.meta.url));
  if (!response.ok) throw new Error(`dome.json: HTTP ${response.status}`);
  const dome = await response.json();
  const side = (value, plus, minus) => `${Math.abs(value)}° ${value < 0 ? minus : plus}`;
  $("limit-place").textContent = `${side(dome.latDeg, "N", "S")}, ${side(dome.lonDeg, "E", "W")}`;
  if (dome.closedNights?.length) $("limit-closed").textContent = closedText(dome.closedNights);
  const planners = dome.holdCallers ?? [];
  $("planners").hidden = !planners.length;
  $("planners").append(...planners.flatMap((origin, i) => [i ? ", " : "", h("a", { href: `${origin}/` }, new URL(origin).host)]), ".");
  prefill(dome);
  $("check-form").addEventListener("submit", (event) => check(dome, event));
  drawHolds();
  // A hold is made in another window of this site.
  window.addEventListener("storage", drawHolds);
  window.addEventListener("focus", drawHolds);
  await drawTonight(dome);
}

start().catch((error) => {
  console.error(error);
  $("tonight-line").textContent = "Tonight's sky could not be worked out.";
  $("fatal").textContent = "This page could not load its own settings, so it cannot answer. Reload it to try again.";
  $("fatal").hidden = false;
});
