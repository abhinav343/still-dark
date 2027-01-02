// "Open your own dome": a form that shows what a visitor's telescope would add, how its agent
// would answer, and makes its whole website as a ZIP file. All of it happens in this browser.
import { canTake, countJoining, countWindow } from "./planner/count.js";
import { loadPlanets } from "./planner/data.js";
import { domeFiles } from "./planner/dome-kit.js";
import { networkNameFor, settingsProblems } from "./planner/dome-settings.js";
import { eventFromId, explainGaps, segmentsFrom } from "./planner/search.js";
import { store } from "./planner/store.js";
import { zipParts } from "./planner/zip.js";
import { breather, clearRefusal, day, download, duration, formatter, h, listText, markField, minutes, range, sentence, show, UTC } from "./parts.js";

const NAMES = {
  network: "Name", label: "Name", area: "The place", latDeg: "Latitude", lonDeg: "Longitude", minAltDeg: "Lowest altitude", maxSunAltDeg: "Dark enough",
  apertureCm: "Mirror or lens", faintestVmag: "Faintest star", minDepthPct: "Smallest dip", closedNights: "Closed nights:",
};
/** What the sky sums need. The rest only matters for the website itself. */
const SKY = ["latDeg", "lonDeg", "minAltDeg", "maxSunAltDeg", "faintestVmag", "minDepthPct"];
const NUMBERS = [...SKY, "apertureCm"];
const $ = (id) => document.getElementById(id);
const date = formatter({ ...UTC, day: "numeric", month: "long" });

export function startJoin({ partners, shortName }) {
  const form = $("join-form");
  const box = $("join-error");
  const field = (name) => form.elements.namedItem(name);
  // Fields the visitor has changed keep their words when the home above changes.
  const touched = new Set();
  let counting = null;
  let counted = "";

  function read() {
    const config = { label: field("label").value.trim(), demo: !field("real").checked, area: field("area").value.trim() };
    for (const name of NUMBERS) config[name] = field(name).value.trim() === "" ? NaN : Number(field(name).value);
    config.closedNights = field("closedNights").value.split(/[\s,;]+/).filter(Boolean);
    config.network = networkNameFor(config.label);
    return config;
  }

  function problemsIn(config) {
    const problems = settingsProblems(config);
    // Two agents with one name cannot work in the same planner.
    if (["still_dark", ...partners.map((p) => p.id)].includes(config.network)) problems.push({ field: "label", text: "is taken by a site on this page. Choose another" });
    return problems;
  }

  /* ---------- what it would add, and how it would answer ---------- */

  function drawGain({ before, after }, { startMs, endMs }) {
    const more = after - before;
    $("join-gain").textContent = more ? `${more} more whole transit${more === 1 ? "" : "s"}` : "No more whole transits";
    const [from, to] = [date.format(startMs), date.format(endMs)];
    const dates = `${from.split(" ")[1] === to.split(" ")[1] ? from.split(" ")[0] : from} to ${to}`;
    $("join-note").textContent = `From ${dates}, the three demo domes can record ${before} transits whole between them. ${more ? `With yours, ${after}.` : "With these limits, yours adds none."} The count is of what the sky allows, not of cloud.`;
    const bars = [[before, 0, "Three demo domes"], [before, more, "With yours"]];
    $("join-bars").style.setProperty("--most", String(Math.max(1, after)));
    $("join-bars").replaceChildren(...bars.map(([had, added, words]) => h("li", { style: { "--alone": String(had), "--added": String(added) } },
      h("b", {}, String(had + added)), h("span", {}, words), h("i", { "aria-hidden": "true" }))));
  }

  async function count(config) {
    counting?.abort();
    const { signal } = counting = new AbortController();
    const window = countWindow();
    const result = await countJoining(config, { planets: await loadPlanets(), domes: partners, window, pause: breather(), signal });
    if (result) drawGain(result, window);
  }

  async function drawAnswer(config) {
    const { selected } = store.getState();
    const event = selected && eventFromId(await loadPlanets(), selected.transitId);
    $("join-answer").hidden = !event;
    if (!event) return;
    const segments = canTake(config, event.planet) ? segmentsFrom(config, event) : [];
    const total = segments.reduce((sum, s) => sum + minutes(s.startMs, s.endMs), 0);
    const why = canTake(config, event.planet) ? explainGaps(config, event, segments).map((g) => g.text).join(", and ")
      : event.planet.vmag > config.faintestVmag ? `the star is V ${event.planet.vmag}, too faint for the limit you set` : `the dip is ${event.planet.depthPct}%, smaller than the limit you set`;
    $("join-answer").replaceChildren(
      h("p", { class: "a-who" }, `If this page asked it about ${event.planet.name} on ${day(event.startMs)}, ${range(event.startMs, event.endMs)} UTC, it would say:`),
      h("p", { class: `a-main${total ? " a-yes" : ""}` }, total ? `Yes, ${listText(segments.map((s) => range(s.startMs, s.endMs)))} UTC. ${duration(total)}.` : "No."),
      h("p", {}, `${sentence(why)} Its own site also checks closed nights, bookings and cloud.`.trim()));
  }

  function draw() {
    const config = read();
    const wrong = settingsProblems(config).filter((p) => SKY.includes(p.field));
    if (wrong.length) {
      counting?.abort();
      counted = "";
      $("join-gain").textContent = "What it would add";
      $("join-note").textContent = `${NAMES[wrong[0].field]} ${wrong[0].text}.`;
      $("join-bars").replaceChildren();
      $("join-answer").hidden = true;
      return;
    }
    drawAnswer(config).catch(console.error);
    const key = SKY.map((name) => config[name]).join();
    if (key !== counted) count(config).catch(console.error);
    counted = key;
  }

  /* ---------- the form ---------- */

  /** Start from the visitor's own place, so that the sums above have something to work with. */
  function fillFrom(home) {
    const own = /^My telescope$/.test(home.label);
    const values = {
      label: own ? "My Dome" : `${shortName(home.label)} Dome`, area: own ? "" : home.label.replace(/\s*\(example\)/i, ""),
      latDeg: home.latDeg, lonDeg: home.lonDeg, minAltDeg: home.minAltDeg, maxSunAltDeg: home.maxSunAltDeg,
    };
    const sun = field("maxSunAltDeg");
    if (![...sun.options].some((o) => Number(o.value) === home.maxSunAltDeg)) sun.add(new Option(`Sun ${-home.maxSunAltDeg}° below`, String(home.maxSunAltDeg)));
    for (const [name, value] of Object.entries(values)) if (!touched.has(name)) field(name).value = String(value);
  }

  async function make(event) {
    event.preventDefault();
    clearRefusal(form, box);
    $("join-status").textContent = "";
    const config = read();
    const problems = problemsIn(config);
    if (problems.length) {
      show(box, problems.map((p) => `${NAMES[p.field]} ${p.text}.`).join("\n"));
      const fields = problems.map((p) => field(p.field === "network" ? "label" : p.field));
      fields.forEach((f) => markField(f, box));
      return fields[0].focus();
    }
    const button = form.querySelector("button");
    button.disabled = true;
    try {
      const files = await domeFiles(config);
      const size = files.reduce((sum, f) => sum + f.bytes.length, 0);
      download(`${config.network}.zip`, zipParts(files), "application/zip");
      $("join-status").textContent = `${config.network}.zip is in your downloads: ${files.length} files, ${Math.round(size / 1024)} KB. ${config.demo ? "The site says it is a demo." : ""}`.trim();
    } catch (error) {
      console.error(error);
      show(box, "Some of the files did not load, so the site was not made. Check your connection and try again.");
    } finally {
      button.disabled = false;
    }
  }

  let later = 0;
  form.addEventListener("input", ({ target }) => {
    touched.add(target.name);
    clearTimeout(later);
    later = setTimeout(draw, 250);
  });
  form.addEventListener("submit", make);
  let was = {};
  const follow = () => {
    const { home, selected } = store.getState();
    if (home !== was.home) fillFrom(home);
    if (home !== was.home || selected?.transitId !== was.selected?.transitId) draw();
    was = { home, selected };
  };
  store.subscribe(follow);
  follow();
}
