// The planner page. It draws the store's state and sends every press through planner/api.js,
// the same functions the assistant's actions call.
import * as api from "./planner/api.js";
import { countFrom, countWindow } from "./planner/count.js";
import { loadPlanets } from "./planner/data.js";
import { store } from "./planner/store.js";
import { tonight } from "./planner/labels.js";
import { NightMap } from "./map.js";
import { HOLOVESSEL, skyQuestion } from "./planner/second-look.js";
import { startJoin } from "./join.js";
import { MIN, UTC, breather, clearRefusal, day, download, duration, formatter, h, listText, longDayUtc, minutes, ms, range, refuse, sentence, show, time } from "./parts.js";
import { sunAltitude } from "./sky/index.js";

/** The label for coordinates the visitor typed. */
const OWN_PLACE = "My telescope";
const $ = (id) => document.getElementById(id);
const page = { map: null, partners: [], places: [], start: 0, end: 0, now: Date.now(), consents: new Map(), asking: null, playing: 0, turn: 0, turning: 0, drawnHandover: "", counting: null, looks: new Map() };

/* ---------- small helpers ---------- */

/** Local time at a site. A named time zone gives clock time. Without one, the Sun's time is close enough to plan by. */
function local(site, t) {
  if (site?.timeZone) {
    try { return `${formatter({ timeZone: site.timeZone, weekday: "short", hour: "2-digit", minute: "2-digit" }).format(t).replace(",", "")} local`; } catch { /* unknown zone */ }
  }
  return `about ${time(t + Math.round((site?.lonDeg ?? 0) / 15 * 2) * 30 * MIN)} by the Sun there`;
}

const partner = (id) => page.partners.find((p) => p.id === id);
const shortName = (label) => String(label ?? "").replace(/\s*\((demo|example)\)\s*/i, "").replace(/ Dome$/, "").split(",")[0];
/** The home label inside a sentence. */
const homeName = (home) => (home.label === OWN_PLACE ? "your telescope" : shortName(home.label));
const observerName = (id, home) => (id === "home" ? shortName(home?.label) || "Your telescope" : partner(id)?.label || id);

/** Replace a container's content without dropping keyboard focus. */
function fill(container, ...nodes) {
  const active = container.contains(document.activeElement) ? document.activeElement : null;
  const key = active?.dataset.key;
  container.replaceChildren(...nodes.flat().filter(Boolean));
  if (!active) return;
  const next = (key && container.querySelector(`[data-key="${CSS.escape(key)}"]`)) || container.querySelector("[data-key]");
  next?.focus({ preventScroll: true });
}

/* ---------- the map and the time slider ---------- */

/** Who observes when: the joined plan if there is one, otherwise the home part and each checked answer. */
function legsOf(state) {
  if (!state.selected) return [];
  if (state.handover?.transitId === state.selected.transitId) return state.handover.legs;
  return (state.selected.homeSegments || []).map((s) => ({ observer: "home", start: s.start, end: s.end }));
}

function setRange(start, end, t) {
  page.start = start;
  page.end = end;
  $("scrub").max = String(minutes(start, end));
  page.now = Math.max(start, Math.min(end, t));
}

function drawTime() {
  const state = store.getState();
  const t = page.now;
  const legs = legsOf(state);
  const on = new Set(legs.filter((l) => ms(l.start) <= t && t <= ms(l.end)).map((l) => l.observer));
  const describe = (site) => {
    if (on.has(site.id)) return "Observing";
    const alt = sunAltitude(t, site.latDeg, site.lonDeg);
    return alt > -0.8 ? "Daylight" : alt > (site.maxSunAltDeg ?? -12) ? "Twilight" : "Dark";
  };
  const sites = [
    { id: "home", label: shortName(state.home.label) || "You", latDeg: state.home.latDeg, lonDeg: state.home.lonDeg, maxSunAltDeg: state.home.maxSunAltDeg, home: true },
    ...page.partners.map((p) => ({ id: p.id, label: shortName(p.label), latDeg: p.latDeg, lonDeg: p.lonDeg, maxSunAltDeg: p.maxSunAltDeg })),
  ].map((site) => ({ ...site, active: on.has(site.id), state: describe(site) }));
  page.map?.setTime(t + page.turn);
  page.map?.setSites(sites);
  const slider = $("scrub");
  slider.value = String(minutes(page.start, t));
  $("scrub-time").textContent = `${time(t)} UTC`;
  $("scrub-day").textContent = longDayUtc.format(t);
  const words = sites.map((s) => `${s.label}: ${s.state.toLowerCase()}`).join(". ");
  slider.setAttribute("aria-valuetext", `${time(t)} UTC, ${day(t)}. ${words}.`);
  const observing = sites.filter((s) => s.active).map((s) => s.label);
  $("scrub-state").textContent = !state.selected ? "Showing the next 24 hours."
    : observing.length ? `${listText(observing)} can observe now.`
      : t < ms(state.selected.window.start) || t > ms(state.selected.window.end) ? "Outside the window you need."
        : "Nobody is covering this moment yet.";
  const part = state.selected ? (t - ms(state.selected.window.start)) / (ms(state.selected.window.end) - ms(state.selected.window.start)) : -1;
  const lanes = document.querySelector("#transit-body .lanes");
  if (lanes) {
    lanes.style.setProperty("--p", String(part));
    lanes.classList.toggle("has-now", part >= 0 && part <= 1);
  }
}

function drawScrubLegs(state) {
  const place = (from, to) => ({ "--from": `${((ms(from) - page.start) / (page.end - page.start)) * 100}%`, "--size": `${((ms(to) - ms(from)) / (page.end - page.start)) * 100}%` });
  const nodes = [];
  if (state.selected) {
    nodes.push(h("i", { class: "need", style: place(state.selected.window.start, state.selected.window.end) }));
    for (const leg of legsOf(state)) nodes.push(h("i", { class: leg.observer === "home" ? "leg-home" : "leg-dome", style: place(leg.start, leg.end) }));
  }
  $("scrub-legs").replaceChildren(...nodes);
}

/** Let the next jump on this page glide. */
function glide() {
  const page = document.documentElement;
  page.classList.add("gliding");
  clearTimeout(glide.end);
  glide.end = setTimeout(() => page.classList.remove("gliding"), 1000);
}

/** Turn the Earth to the new moment, the short way round, so the night visibly moves there. */
function turnFrom(before) {
  stopTurning();
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const whole = 1440 * MIN;
  let gap = (page.now - before) % whole;
  if (gap > whole / 2) gap -= whole;
  if (gap < -whole / 2) gap += whole;
  page.turn = -gap;
  let began = 0;
  const step = (stamp) => {
    began ||= stamp;
    const left = 1 - Math.min(1, (stamp - began) / 1400);
    page.turn = -gap * left ** 3;
    page.map?.setTime(page.now + page.turn);
    page.turning = left ? requestAnimationFrame(step) : 0;
  };
  page.turning = requestAnimationFrame(step);
}

function stopTurning() {
  cancelAnimationFrame(page.turning);
  page.turning = 0;
  page.turn = 0;
}

function stopPlaying() {
  stopTurning();
  cancelAnimationFrame(page.playing);
  page.playing = 0;
  $("scrub-play").textContent = "Play the night";
}

function play() {
  if (page.playing) return stopPlaying();
  stopTurning();
  $("scrub-play").textContent = "Pause";
  if (page.now >= page.end - MIN) page.now = page.start;
  const speed = (page.end - page.start) / 9000;
  let last = performance.now();
  const step = (stamp) => {
    page.now = Math.min(page.end, page.now + (stamp - last) * speed);
    last = stamp;
    drawTime();
    if (page.now >= page.end) return stopPlaying();
    page.playing = requestAnimationFrame(step);
  };
  page.playing = requestAnimationFrame(step);
}

/* ---------- where are you ---------- */

const isExample = (home) => /example/i.test(home?.label || "");

function drawHome(home) {
  // The search starts tonight at that place, unless the visitor chose a date.
  const date = $("search-date");
  if (!date.value || date.value === page.tonight) date.value = tonight(home.lonDeg);
  page.tonight = tonight(home.lonDeg);
  $("home-lat").value = home.latDeg;
  $("home-lon").value = home.lonDeg;
  $("home-alt").value = home.minAltDeg;
  const sun = $("home-sun");
  if (![...sun.options].some((o) => Number(o.value) === home.maxSunAltDeg)) sun.add(new Option(`Sun ${-home.maxSunAltDeg}° below`, String(home.maxSunAltDeg)));
  sun.value = String(home.maxSunAltDeg);
  const at = page.places.findIndex((p) => p.latDeg === home.latDeg && p.lonDeg === home.lonDeg);
  $("home-place").value = $("count-place").value = at < 0 ? "own" : String(at);
  $("home-note").textContent = isExample(home)
    ? `This is an example: ${home.label.replace(/\s*\(example\)/i, "")}. Change it to your own place.`
    : `Planning for ${home.label === OWN_PLACE ? "your own coordinates" : home.label}.`;
}

function fillPlaces() {
  for (const id of ["home-place", "count-place"]) $(id).replaceChildren(...page.places.map((p, i) => new Option(p.label, String(i))), new Option("My own coordinates", "own"));
}

function pickPlace() {
  const place = page.places[Number($("home-place").value)];
  if (!place || $("home-place").value === "own") return $("home-lat").focus();
  $("home-lat").value = place.latDeg;
  $("home-lon").value = place.lonDeg;
  if (place.minAltDeg !== undefined) $("home-alt").value = place.minAltDeg;
  return newHome();
}

/* ---------- alone and together, counted for this home ---------- */

function drawCount(home, count, { startMs, endMs }) {
  const own = home.label === OWN_PLACE;
  const who = own ? "your telescope" : `a telescope in ${shortName(home.label)}`;
  const [from, to] = [startMs, endMs].map((t) => formatter({ ...UTC, day: "numeric", month: "long" }).format(t));
  const year = new Date(endMs).getUTCFullYear();
  const { alone, withDomes, together, sharing, planets } = count;
  $("count-heading").replaceChildren(h("span", {}, `Alone, ${alone}.`), " ", h("span", {}, `Together, ${together}.`));
  const sky = "The count is of what the sky allows, not of cloud.";
  $("count-note").textContent = together
    ? `That is how many transits ${who} can record from start to finish in two weeks. I counted ${planets} planets from ${from.split(" ")[1] === to.split(" ")[1] ? from.split(" ")[0] : from} to ${to} ${year}. Of the ${together}, ${sharing} also ${sharing === 1 ? "has" : "have"} the 20 shared minutes this page asks for at each handover. ${sky}`
    : `I counted ${planets} planets from ${from} to ${to} ${year}, and ${who} can start none of their transits that could then be finished. It is too light there, or the stars stay too low. ${sky}`;
  const bars = [[alone, own ? "Yours alone" : `${shortName(home.label)} alone`], [withDomes, "With the three demo domes"], [together, "With five places around the world"]];
  $("count-bars").style.setProperty("--most", String(Math.max(1, withDomes, together)));
  $("count-bars").replaceChildren(...bars.map(([total, words]) => h("li", { style: { "--alone": String(alone), "--added": String(total - alone) } },
    h("b", {}, String(total)), h("span", {}, words), total ? h("i", { "aria-hidden": "true" }) : null)));
}

/** Count again for a new home, in short steps so the page stays quick. The opening numbers are in the page already. */
async function recount(home, quiet) {
  page.counting?.abort();
  const { signal } = page.counting = new AbortController();
  const window = countWindow();
  const count = await countFrom(home, { planets: await loadPlanets(), domes: page.partners, window, pause: breather(), signal });
  if (!count) return;
  drawCount(home, count, window);
  if (!quiet) $("count-status").textContent = `For ${homeName(home)}: alone, ${count.alone}. Together, ${count.together}.`;
}

const numberIn = (id) => ($(id).value.trim() === "" ? NaN : Number($(id).value));

/** Use the place in the form. Returns false when it is refused, and shows why. */
async function applyHome() {
  const form = $("home-form");
  const box = $("home-error");
  clearRefusal(form, box);
  const [latDeg, lonDeg] = [numberIn("home-lat"), numberIn("home-lon")];
  const known = page.places.find((p) => p.latDeg === latDeg && p.lonDeg === lonDeg);
  const label = known ? known.label.replace(/\s*\(example\)/i, "") : OWN_PLACE;
  const result = await api.setHome({ ...(known?.timeZone ? { timeZone: known.timeZone } : {}), label, latDeg, lonDeg, minAltDeg: numberIn("home-alt"), maxSunAltDeg: numberIn("home-sun") });
  if (!result.ok) refuse(form, box, result);
  return result.ok;
}

/** Plan for the place in the form, and open its best transit. */
async function newHome() {
  if (!await applyHome()) return false;
  await runSearch();
  await openBest();
  return true;
}

const homeChanged = () => {
  const { home } = store.getState();
  return [["home-lat", home.latDeg], ["home-lon", home.lonDeg], ["home-alt", home.minAltDeg], ["home-sun", home.maxSunAltDeg]].some(([id, value]) => numberIn(id) !== value);
};

/** Bring the results into view after a press, when they are below the screen. */
function showResults() {
  const words = $("results-status");
  if (words.getBoundingClientRect().top > window.innerHeight - 160) words.scrollIntoView();
  words.focus({ preventScroll: true });
}

async function submitHome(event) {
  event.preventDefault();
  if (await newHome()) showResults();
}

async function submitSearch(event) {
  event.preventDefault();
  if (homeChanged() && !await applyHome()) return;
  const found = await runSearch();
  if (found?.ok) showResults();
}

/* ---------- find transits ---------- */

function searchOptions() {
  const options = { fromDate: $("search-date").value, nights: numberIn("search-nights"), show: $("search-form").elements.namedItem("show").value };
  if ($("search-vmag").value) options.maxVmag = numberIn("search-vmag");
  if ($("search-depth").value) options.minDepthPct = numberIn("search-depth");
  return options;
}

async function runSearch() {
  const form = $("search-form");
  const box = $("search-error");
  clearRefusal(form, box);
  $("results-status").textContent = "Working out the nights.";
  // Let the browser paint that line before the search takes the thread.
  await new Promise((done) => setTimeout(done, 30));
  try {
    const result = await api.search(searchOptions());
    if (result && result.ok === false) refuse(form, box, result);
    return result;
  } catch (error) {
    console.error(error);
    show(box, "The search stopped with an error. Change a limit and try again.");
    $("results-status").textContent = "The search did not finish.";
    return null;
  }
}

/** The bar of one window: outline for what is needed, solid for what home covers. */
function windowBar(transit) {
  const from = ms(transit.window.start);
  const size = ms(transit.window.end) - from;
  return h("span", { class: "bar", "aria-hidden": "true" }, (transit.homeSegments || []).map((s) =>
    h("i", { style: { "--from": `${((ms(s.start) - from) / size) * 100}%`, "--size": `${((ms(s.end) - ms(s.start)) / size) * 100}%` } })));
}

function coverage(transit) {
  const size = ms(transit.window.end) - ms(transit.window.start);
  const seen = (transit.homeSegments || []).reduce((sum, s) => sum + ms(s.end) - ms(s.start), 0);
  return Math.round((seen / size) * 100);
}

function whyCut(transit) {
  const part = coverage(transit);
  if (part >= 100) return "The whole window is yours.";
  return `${sentence([transit.whyPartial].flat().filter(Boolean).join(". ") || "Part of the window is out of reach")} You get ${part}%.${transit.reachPct > part ? ` With the domes, up to ${Math.floor(transit.reachPct)}%.` : ""}`;
}

function drawResults(state) {
  const { status, transits = [], total = 0, note } = state.search;
  const words = $("results-status");
  $("results-key").hidden = status !== "done" || !transits.length;
  if (status === "running") { words.textContent = "Working out the nights."; return; }
  if (status === "error") {
    words.textContent = sentence(note || "The search did not finish. Change a limit and try again");
    return $("results-list").replaceChildren();
  }
  if (status !== "done") return;
  const place = homeName(state.home);
  if (!transits.length) {
    words.textContent = `No transits found for ${place}. ${sentence(note) || "Allow fainter stars, smaller dips or more nights."}`;
  } else {
    words.textContent = total > transits.length ? `${total} transits for ${place}. Here are the best ${transits.length}.` : `${total} transit${total === 1 ? "" : "s"} for ${place}.`;
    if (note) words.textContent += ` ${sentence(note)}`;
  }
  const rows = transits.map((t) => {
    const start = ms(t.window.start);
    return h("li", { "data-id": t.transitId },
      h("p", { class: "r-date" }, h("strong", {}, day(start)), h("span", {}, `${range(start, ms(t.window.end))} UTC`), h("span", {}, local(state.home, start))),
      h("div", { class: "r-planet" },
        h("button", { type: "button", "data-key": t.transitId, on: { click: () => choose(t.transitId) } }, t.planet.replace(/ (?=\S+$)/, "\u00a0")),
        h("span", {}, `V ${Number(t.vmag).toFixed(1)}, dips ${Number(t.depthPct).toFixed(1)}%`)),
      h("div", { class: "r-window" }, windowBar(t), h("p", {}, whyCut(t))));
  });
  fill($("results-list"), rows);
}

function markChosen(state) {
  for (const row of $("results-list").children) {
    const chosen = row.dataset.id === state.selected?.transitId;
    row.classList.toggle("is-chosen", chosen);
    row.querySelector("button")?.setAttribute("aria-pressed", String(chosen));
  }
}

async function choose(transitId, quiet = false) {
  stopAsking();
  const result = await api.selectTransit(transitId);
  if (result && result.ok === false) {
    $("results-status").textContent = `${sentence(result.reason)} Pick another transit.`;
    return;
  }
  if (!quiet) {
    glide();
    $("transit").scrollIntoView();
    $("transit-heading").focus({ preventScroll: true });
  }
}

/** Open a real transit without being asked, if possible one that home starts and dawn cuts short. */
async function openBest() {
  const { selected, search } = store.getState();
  const partly = (search.transits || []).filter((t) => coverage(t) >= 35 && coverage(t) <= 90);
  const best = partly.find((t) => /^dawn/i.test(t.whyPartial || "")) || partly[0] || search.transits?.[0];
  if (!selected && best) await choose(best.transitId, true);
}

/* ---------- the chosen transit ---------- */

/** Expected brightness across the window. The depth is drawn large, not to scale. */
function dipShape(t) {
  const from = ms(t.window.start);
  const at = (iso) => (((ms(iso) - from) / (ms(t.window.end) - from)) * 1000).toFixed(1);
  const SVG = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(SVG, "svg");
  const path = document.createElementNS(SVG, "path");
  const [a, d] = [Number(at(t.ingress)), Number(at(t.egress))];
  const slope = (d - a) * 0.12;
  path.setAttribute("d", `M0 0H${a}L${a + slope} 62H${d - slope}L${d} 0H1000V100H0Z`);
  svg.setAttribute("viewBox", "0 0 1000 100");
  svg.setAttribute("preserveAspectRatio", "none");
  svg.append(path);
  return svg;
}

function lane(name, detail, segments, kind, t) {
  const from = ms(t.window.start);
  const size = ms(t.window.end) - from;
  return h("div", { class: `lane ${kind}` },
    h("p", { class: "lane-name" }, h("strong", {}, name), h("span", {}, detail)),
    h("div", { class: "lane-track", "aria-hidden": "true" }, segments.map((s) =>
      h("i", { style: { "--from": `${((ms(s.start) - from) / size) * 100}%`, "--size": `${((ms(s.end) - ms(s.start)) / size) * 100}%` } }))));
}

const spans = (segments) => listText(segments.map((s) => range(ms(s.start), ms(s.end))));

function moonText(moon) {
  if (!moon) return "";
  const lit = Math.round((moon.illumination <= 1 ? moon.illumination * 100 : moon.illumination));
  return `Moon ${lit}% lit, ${Math.round(moon.separationDeg)}° away.`;
}

function referenceLink(reference) {
  return /^https:\/\//.test(reference?.url || "") ? h("a", { href: reference.url, rel: "noopener" }, `Timing from ${reference.label || "this paper"}`) : null;
}

/** How far off the published timing may be, or the planner's own note about it. */
function timingLine(t) {
  if (t.timingUncertaintyMin > 15) return h("p", { class: "notice" }, t.timingNote);
  return t.timingNote ? h("p", { class: "t-facts" }, t.timingNote) : null;
}

function drawTransit(state) {
  const t = state.selected;
  $("ask").hidden = !t;
  $("ask-needless").hidden = !t || coverage(t) < 100;
  if (!t) {
    $("transit-heading").textContent = "Pick a transit";
    return fill($("transit-body"), h("p", { class: "empty" }, "Choose a transit in the list above. Its window, and the part you would miss, appear here."));
  }
  $("transit-heading").textContent = t.planet;
  const [from, to] = [ms(t.window.start), ms(t.window.end)];
  const lanes = [];
  const home = t.homeSegments || [];
  lanes.push(lane(shortName(state.home.label) || "Your telescope", home.length ? `${spans(home)} UTC` : "Cannot see any of it", home, "lane-home", t));
  for (const p of page.partners) {
    const answer = state.asks?.[p.id]?.answer;
    if (state.asks?.[p.id]?.status !== "answered" || !answer?.segments?.length) continue;
    const bad = state.handover?.checks?.find((c) => c.partnerId === p.id && !c.agrees);
    lanes.push(lane(p.label, `${bad ? "Left out. " : ""}${spans(answer.segments)} UTC`, answer.segments, bad ? "lane-dome lane-doubt" : "lane-dome", t));
  }
  const gaps = state.handover?.transitId === t.transitId ? state.handover.gaps : t.gaps || [];
  if (gaps.length) lanes.push(lane("Nobody yet", `${spans(gaps)} UTC`, gaps, "lane-gap", t));
  const at = (value) => `${((value - from) / (to - from)) * 100}%`;
  const hours = [];
  for (let hour = Math.ceil(from / 3600000) * 3600000; hour < to - (to - from) * 0.05; hour += 3600000) hours.push(h("span", { style: { "--from": at(hour) } }, time(hour)));
  const moments = [["Dip starts", t.ingress], ["Middle", t.mid], ["Dip ends", t.egress]];
  fill($("transit-body"),
    h("p", { class: "t-when" }, `${longDayUtc.format(from)}, ${range(from, to)} UTC. ${sentence(local(state.home, from))}`),
    t.timingUncertaintyMin > 15 ? timingLine(t) : null,
    h("div", { class: "lanes", role: "group", "aria-label": "Timeline of the window" },
      h("div", { class: "lane lane-dip" },
        h("p", { class: "lane-name" }, h("strong", {}, "The star"), h("span", {}, `Dips ${Number(t.depthPct).toFixed(1)}%. Drawn deeper than life.`)),
        h("div", { class: "lane-track" }, dipShape(t), moments.map(([name, iso]) => h("span", { class: "moment", style: { "--from": at(ms(iso)) } }, h("b", {}, name), time(ms(iso)))))),
      lanes,
      h("div", { class: "lane lane-hours", "aria-hidden": "true" }, h("p", { class: "lane-name" }, "UTC"), h("div", { class: "lane-track" }, hours))),
    h("p", { class: "t-facts" },
      `${duration(minutes(from, to))} needed: the ${duration(minutes(ms(t.ingress), ms(t.egress)))} transit and an hour of steady light on each side. ${whyCut(t)} `,
      `The star is ${t.star}, V ${Number(t.vmag).toFixed(1)}. ${moonText(t.moon)} `, referenceLink(t.reference)),
    t.timingUncertaintyMin > 15 ? null : timingLine(t));
}

/* ---------- ask the domes ---------- */

function stopAsking() {
  page.asking?.abort();
  page.asking = null;
  for (const answer of page.consents.values()) answer.resolve(false);
  page.consents.clear();
}

/** api.askPartner calls this before it contacts anyone. The row then shows the exact request. */
function consentFor(info) {
  return new Promise((resolve) => {
    page.consents.set(info.partnerId, { ...info, resolve });
    drawAsks(store.getState());
  });
}

function answerConsent(id, yes) {
  const waiting = page.consents.get(id);
  page.consents.delete(id);
  waiting?.resolve(yes);
  drawAsks(store.getState());
  const next = page.partners.find((p) => page.consents.has(p.id));
  (next ? document.querySelector(`[data-key="ask-${next.id}"]`) : document.getElementById(`dome-${id}`))?.focus();
}

const isIdle = (entry) => !entry || entry.status === "idle";

async function ask(id) {
  page.asking ||= new AbortController();
  const { signal } = page.asking;
  try {
    await api.askPartner(id, { consent: consentFor, signal });
  } catch (error) {
    if (!signal.aborted) console.error(error);
  } finally {
    page.consents.delete(id);
    if (!signal.aborted) drawAsks(store.getState());
  }
}

function askAll() {
  const { asks } = store.getState();
  for (const p of page.partners) if (isIdle(asks[p.id])) ask(p.id);
  requestAnimationFrame(() => document.querySelector("#ask-list [data-key^='ask-']")?.focus());
}

function answerLines(id, answer, state) {
  const lines = [];
  const reasons = [answer.reasons].flat().filter(Boolean).map(sentence).join(" ");
  if (answer.canHelp && answer.segments?.length) {
    const total = answer.segments.reduce((sum, s) => sum + minutes(ms(s.start), ms(s.end)), 0);
    lines.push(h("p", { class: "a-main a-yes" }, `Yes, ${spans(answer.segments)} UTC. ${duration(total)}.`));
    if (reasons) lines.push(h("p", {}, reasons));
  } else {
    lines.push(h("p", { class: "a-main" }, "No."), h("p", {}, reasons || "It gave no reason."));
  }
  if (answer.canHelp) {
    lines.push(h("p", {}, answer.cloudPct === null || answer.cloudPct === undefined
      ? "Cloud unknown: no forecast came back for this time. The sky geometry still holds."
      : `Cloud ${Math.round(answer.cloudPct)}% expected.`, answer.weatherSource && answer.cloudPct != null ? ` Forecast: ${answer.weatherSource}.` : ""));
    for (const o of (state.handover?.overlaps || []).filter((x) => x.from === id || x.to === id)) {
      const other = observerName(o.from === id ? o.to : o.from, state.home);
      lines.push(h("p", {}, `Overlaps ${other} by ${Math.round(o.minutes)} minutes${o.enough ? "." : ", less than the 20 you need."}`));
    }
  }
  const check = state.handover?.checks?.find((c) => c.partnerId === id);
  if (check && !check.agrees) lines.push(h("p", { class: "notice" }, `Our own check disagrees. ${sentence(check.note)} This answer is left out of the coverage.`));
  return lines;
}

/** One line that says how the asking went, for people who cannot see the rows change. */
function sayAnswers(state) {
  const said = page.partners.map((p) => {
    const { status, answer } = state.asks[p.id] || {};
    if (status === "failed") return `${p.label}: no answer.`;
    if (status !== "answered") return "";
    return answer.canHelp ? `${p.label}: yes, ${spans(answer.segments)} UTC.` : `${p.label}: no.`;
  }).filter(Boolean);
  if (said.length && state.handover) said.push(`Covered so far: ${Math.floor(state.handover.coveragePct)}%.`);
  if ($("ask-status").textContent !== said.join(" ")) $("ask-status").textContent = said.join(" ");
}

function drawAsks(state) {
  if (!state.selected) return;
  const asks = state.asks || {};
  sayAnswers(state);
  $("ask-all").hidden = page.partners.every((p) => !isIdle(asks[p.id]));
  fill($("ask-list"), page.partners.map((p) => {
    const entry = asks[p.id] || { status: "idle" };
    const waiting = page.consents.get(p.id);
    const button = (key, text, style, run) => h("button", { type: "button", class: `btn ${style}`, "data-key": `${key}-${p.id}`, "aria-label": `${text}: ${p.label}`, on: { click: run } }, text);
    let status = entry.status;
    let body;
    if (waiting) {
      status = "consent";
      body = [
        h("p", {}, `Can you watch ${state.selected.star} on ${day(ms(state.selected.window.start))}, ${range(ms(state.selected.window.start), ms(state.selected.window.end))} UTC? Below is the whole question, as it goes to the dome's own site:`),
        // Dates keep together on one line. Only the display changes, not what is sent.
        h("blockquote", {}, waiting.text.replace(/(\d{4})-(\d\d)-(\d\d)/g, "$1\u2011$2\u2011$3")),
        h("p", { class: "btns" }, button("ask", "Ask", "btn-ink", () => answerConsent(p.id, true)), button("no", "Don't ask", "btn-line", () => answerConsent(p.id, false))),
      ];
    } else if (status === "asking" || status === "consent") {
      status = "asking";
      body = [h("p", { class: "a-main a-busy" }, "Asking.")];
    } else if (status === "answered") {
      body = answerLines(p.id, entry.answer || {}, state);
    } else if (status === "declined") {
      body = [h("p", { class: "a-main" }, "Not asked."), h("p", {}, `Nothing was sent to ${p.label}.`), h("p", { class: "btns" }, button("retry", "Ask after all", "btn-line", () => ask(p.id)))];
    } else if (status === "failed") {
      body = [
        h("p", { class: "a-main" }, "No answer."),
        h("p", {}, `${sentence(entry.reason || entry.answer?.reason || "Its site could not be reached")} Answers from the other domes still count.`),
        h("p", { class: "btns" }, button("retry", "Try again", "btn-line", () => ask(p.id))),
      ];
    } else {
      body = [h("p", {}, "Not asked yet.")];
    }
    const no = status === "answered" && !entry.answer?.canHelp;
    return h("li", { class: `ask-row is-${status}${no ? " is-no" : ""}` },
      h("div", { class: "ask-who" },
        h("h4", { id: `dome-${p.id}`, tabindex: "-1", "data-key": `dome-${p.id}` }, p.label),
        h("p", {}, p.area, p.demo ? ". Demo telescope." : "."),
        h("p", {}, h("a", { href: `${p.origin}/`, rel: "noopener" }, new URL(p.origin).host))),
      h("div", { class: "ask-what", role: "group", "aria-label": p.label }, body));
  }));
}

/* ---------- the handover ---------- */

/** From this much forecast cloud, the page warns that a leg may be lost. */
const CLOUDY_PCT = 70;

const VERDICTS = {
  complete: "Between them, these telescopes can see the whole window if the sky is clear.",
  partial: "Part of the window is still open.",
  no_help: "Your own part is all there is. Another transit may do better.",
};

function siteOf(id, home) {
  return id === "home" ? home : partner(id);
}

/** The plan as plain text, for a message or a logbook. */
function planText({ transit, handover, home, holds }) {
  const heldAs = (l) => { const hold = holds[api.holdKey(transit.transitId, l)]; return hold?.status === "held" ? `, held as ${hold.reference}` : ""; };
  const lines = [
    `${transit.planet}, ${longDayUtc.format(ms(transit.window.start))}`,
    `Window: ${range(ms(transit.window.start), ms(transit.window.end))} UTC. Mid-transit ${time(ms(transit.mid))} UTC.`,
    `RA ${transit.ra}, Dec ${transit.dec}, V ${transit.vmag}, depth ${transit.depthPct}%.`, "",
    ...handover.legs.map((l) => `${observerName(l.observer, home)}: ${range(ms(l.start), ms(l.end))} UTC (${local(siteOf(l.observer, home), ms(l.start))})${l.cloudPct == null ? "" : `, cloud ${Math.round(l.cloudPct)}%`}${heldAs(l)}`), "",
    ...handover.overlaps.map((o) => `Overlap ${observerName(o.from, home)} and ${observerName(o.to, home)}: ${Math.round(o.minutes)} min${o.enough ? "" : " (under the 20 needed)"}`),
    `Covered: ${Math.round(handover.coveragePct)}%.`,
    ...handover.gaps.map((g) => `Gap: ${range(ms(g.start), ms(g.end))} UTC`),
    "Partner domes marked demo are not real telescopes. Made with Still Dark.",
  ];
  return lines.join("\n");
}

async function copyPlan(text) {
  let copied = true;
  try { await navigator.clipboard.writeText(text); } catch {
    const area = h("textarea", { class: "sr" });
    area.value = text;
    document.body.append(area);
    area.select();
    copied = document.execCommand("copy");
    area.remove();
  }
  $("plan-status").textContent = copied ? "Copied as text." : "The browser blocked copying. Print the plan or download the calendar file instead.";
}

function downloadIcs(plan) {
  download(`still-dark-${plan.transit.transitId.replace(/[^a-z0-9-]+/gi, "-")}.ics`, [api.planIcs(plan)], "text/calendar");
  $("plan-status").textContent = "Calendar file downloaded.";
}

/** What the visitor can do about a dome's leg: hold it, or see how that went. */
function booking(transitId, leg, holds) {
  if (leg.observer === "home") return "Your own telescope";
  const label = observerName(leg.observer);
  const key = api.holdKey(transitId, leg);
  const hold = holds[key];
  if (hold?.status === "held") return h("b", { class: "held" }, `Held, ${hold.reference}`);
  if (hold?.status === "waiting") return "Waiting for you in the dome's window.";
  return [
    hold ? h("span", { class: "hold-note", role: "status" }, sentence(hold.reason)) : null,
    h("button", { type: "button", class: "btn btn-small no-print", "data-key": `hold-${key}`, "aria-label": `Hold ${range(ms(leg.start), ms(leg.end))} UTC at ${label}`, on: { click: () => api.holdLeg({ transitId, leg }) } }, hold ? "Try again" : "Hold this time"),
  ];
}

/* ---------- a second opinion from another team's site ---------- */

function setLook(handoverId, look, said, focus) {
  page.looks.set(handoverId, look);
  drawPlan(store.getState());
  if (said) $("plan-status").textContent = said;
  if (focus) document.querySelector(`[data-key="${focus}"]`)?.focus();
}

async function askLook(handoverId) {
  setLook(handoverId, { status: "asking" }, `Asking ${HOLOVESSEL.label}.`);
  const { results } = await api.secondOpinion(handoverId);
  const good = results.filter((r) => r.status === "answered");
  setLook(handoverId, { status: "done", results }, !good.length ? `${HOLOVESSEL.label} did not answer. The plan does not depend on it.`
    : good.every((r) => r.agrees) ? `${HOLOVESSEL.label} agrees.` : `${HOLOVESSEL.label} disagrees. See the plan.`);
}

const sunText = (deg) => `${Math.abs(deg)}° ${deg < 0 ? "below" : "above"} the horizon`;

function lookLine({ label, ask, status, reason, sunDeg, theirSunDeg, agrees, moon }) {
  if (status === "failed") return h("li", {}, h("b", {}, label), ` ${reason}`);
  return h("li", { class: agrees ? "" : "is-short" }, h("b", {}, `${label}, ${time(ms(ask.time))} UTC.`),
    ` ${HOLOVESSEL.label} puts the Sun ${sunText(theirSunDeg)}. This page says ${Math.abs(sunDeg)}° ${sunDeg < 0 ? "below" : "above"}. `,
    agrees ? "They agree." : "They disagree, so check this part yourself before you rely on it.",
    moon ? (moon.altDeg > 0 ? ` The Moon is ${moon.altDeg}° up and ${moon.litPct}% lit.` : " The Moon is down.") : "");
}

/** Under a handover: offer the second opinion, show what would be sent, or show what came back. */
function lookView({ handoverId }) {
  const { ok, checks } = api.checksOf(handoverId);
  if (!ok) return null;
  const look = page.looks.get(handoverId) || { status: "idle" };
  const button = (key, words, style, run) => h("button", { type: "button", class: `btn ${style}`, "data-key": key, on: { click: run } }, words);
  const body = {
    idle: () => [
      h("p", {}, `${HOLOVESSEL.label} is a site by another team. It can work out how high the Sun is at each dome with its own software.`),
      h("p", { class: "btns no-print" }, button("look", "Get a second opinion", "btn-line", () => setLook(handoverId, { status: "consent" }, "", "look-ask"))),
    ],
    consent: () => [
      h("p", {}, `This goes to ${HOLOVESSEL.label} at ${new URL(HOLOVESSEL.origin).host}. It holds the domes' public positions, not yours:`),
      ...checks.map((c) => h("blockquote", {}, skyQuestion(c))),
      h("p", { class: "btns" }, button("look-ask", "Ask", "", () => askLook(handoverId)), button("look-no", "Don't ask", "btn-line", () => setLook(handoverId, { status: "idle" }, `Nothing was sent to ${HOLOVESSEL.label}.`, "look"))),
    ],
    asking: () => [h("p", { class: "a-main a-busy" }, "Asking.")],
    done: () => [
      h("ul", {}, look.results.map(lookLine)),
      h("p", { class: "small" }, look.results.every((r) => r.status === "failed") ? "The plan does not depend on it."
        : `These are the moments when the Sun is highest while a dome observes. Up to 0.7° between the two is normal: ${HOLOVESSEL.label} counts the bending of light by air, and this page does not.`),
      look.results.some((r) => r.status === "failed") ? h("p", { class: "btns no-print" }, button("look", "Try again", "btn-line", () => askLook(handoverId))) : null,
    ],
  }[look.status]();
  return h("section", { class: `look is-${look.status}`, "aria-label": "A second opinion" }, h("h4", {}, checks.length === 1 ? "Is it really dark there?" : "Is it really dark at each dome?"), body);
}

function handoverView({ transit, handover, home, holds, inUse, plan }) {
  const from = ms(transit.window.start);
  const size = ms(transit.window.end) - from;
  const place = (a, b) => ({ "--from": `${((ms(a) - from) / size) * 100}%`, "--size": `${((ms(b) - ms(a)) / size) * 100}%` });
  const doubted = handover.checks.filter((c) => !c.agrees);
  const cloudy = handover.legs.filter((l) => l.cloudPct >= CLOUDY_PCT);
  const helpless = handover.verdict === "no_help";
  // The bars run across once for each new plan, not each time the page is drawn again.
  const fresh = !inUse && page.drawnHandover !== handover.handoverId;
  if (fresh) page.drawnHandover = handover.handoverId;
  const rows = handover.legs.map((l) => {
    const site = siteOf(l.observer, home);
    return h("tr", { class: l.observer === "home" ? "leg-home" : "leg-dome" },
      h("th", { scope: "row" }, observerName(l.observer, home), partner(l.observer)?.demo ? h("small", {}, "Demo telescope") : null),
      h("td", { "data-label": "UTC" }, range(ms(l.start), ms(l.end))),
      h("td", { "data-label": "Local start" }, local(site, ms(l.start))),
      h("td", { "data-label": "Cloud" }, l.cloudPct === null || l.cloudPct === undefined ? "Unknown" : `${Math.round(l.cloudPct)}%`),
      h("td", { "data-label": "Booking" }, booking(transit.transitId, l, holds)));
  });
  return h("div", { class: `sheet${inUse ? " in-use" : ""}` },
    h("div", { class: "sheet-head" },
      helpless ? null : h("p", { class: "cover" }, h("b", {}, `${Math.round(handover.coveragePct)}%`), " covered"),
      h("div", {},
        h("h3", {}, helpless ? `No dome can add to ${transit.planet} so far.` : `${transit.planet}, ${day(from)}`),
        h("p", {}, `${inUse ? "This is your plan. " : ""}${VERDICTS[handover.verdict] || ""} The window is ${range(from, from + size)} UTC.`),
        h("p", { class: "print-only" }, `RA ${transit.ra}°, Dec ${transit.dec}°, V ${transit.vmag}, dips ${transit.depthPct}%. Ingress ${time(ms(transit.ingress))}, middle ${time(ms(transit.mid))}, egress ${time(ms(transit.egress))} UTC.`))),
    h("div", { class: `relay${fresh ? " is-new" : ""}`, "aria-hidden": "true" },
      handover.legs.map((l, i) => h("i", { class: `${l.observer === "home" ? "leg-home" : "leg-dome"}${(ms(l.start) - from) / size > 0.75 ? " is-late" : ""}`, style: { ...place(l.start, l.end), "--row": String(i) } }, h("span", {}, shortName(observerName(l.observer, home))))),
      handover.gaps.map((g) => h("i", { class: "leg-gap", style: { ...place(g.start, g.end), "--row": "0" } }))),
    h("table", {},
      h("caption", { class: "sr" }, "Who observes when"),
      h("thead", {}, h("tr", {}, ["Telescope", "UTC", "Local start", "Cloud", "Booking"].map((c) => h("th", { scope: "col" }, c)))),
      h("tbody", {}, rows)),
    h("ul", { class: "sheet-notes" },
      cloudy.map((l) => h("li", { class: "is-short" }, `${observerName(l.observer, home)} has ${Math.round(l.cloudPct)}% cloud in the forecast for its part, so that part may be lost.`)),
      handover.overlaps.map((o) => h("li", { class: o.enough ? "" : "is-short" },
        `${observerName(o.from, home)} and ${observerName(o.to, home)} share ${Math.round(o.minutes)} minutes. ${o.enough ? "Enough to match their brightness scales." : "You need 20 to match their brightness scales."}`)),
      handover.gaps.length ? handover.gaps.map((g) => h("li", { class: "is-short" }, `Nobody covers ${range(ms(g.start), ms(g.end))} UTC, ${duration(minutes(ms(g.start), ms(g.end)))}.`)) : h("li", {}, "No gaps."),
      doubted.map((c) => h("li", { class: "is-short" }, `${partner(c.partnerId)?.label || c.partnerId} is left out: ${sentence(c.note)}`)),
      transit.timingUncertaintyMin > 15 ? h("li", { class: "is-short" }, `The published timing could be off by ${Math.round(transit.timingUncertaintyMin)} minutes.`) : null),
    lookView(handover),
    h("div", { class: "btns no-print" }, inUse ? [
      h("button", { type: "button", class: "btn", "data-key": "ics", on: { click: () => downloadIcs(plan) } }, "Download calendar file"),
      h("button", { type: "button", class: "btn btn-line", "data-key": "copy", on: { click: () => copyPlan(planText({ transit, handover, home, holds })) } }, "Copy as text"),
      h("button", { type: "button", class: "btn btn-line", "data-key": "print", on: { click: () => window.print() } }, "Print"),
      h("button", { type: "button", class: "btn btn-line", "data-key": "clear", on: { click: () => { api.clearPlan(); $("plan-status").textContent = "Plan cleared."; } } }, "Clear the plan"),
    ] : [
      helpless ? h("button", { type: "button", class: "btn", "data-key": "again", on: { click: () => { glide(); $("results-status").scrollIntoView(); $("results-status").focus({ preventScroll: true }); } } }, "Pick another transit") : h("button", { type: "button", class: "btn", "data-key": "use", on: { click: () => useHandover(transit.transitId, handover.handoverId) } }, "Use this plan"),
      h("button", { type: "button", class: "btn btn-line", "data-key": "copy", on: { click: () => copyPlan(planText({ transit, handover, home, holds })) } }, "Copy as text"),
    ]));
}

async function useHandover(transitId, handoverId) {
  const result = await api.usePlan({ transitId, handoverId });
  $("plan-status").textContent = result.ok ? "Plan saved on this page." : `${sentence(result.reason)} The plan was not changed.`;
}

function drawPlan(state) {
  const { plan, handover, selected, home, holds } = state;
  const views = [];
  const draft = handover && selected && handover.transitId === selected.transitId && handover.handoverId !== plan?.handover.handoverId;
  if (draft) views.push(handoverView({ transit: selected, handover, home, holds, inUse: false }));
  if (plan) views.push(handoverView({ transit: plan.transit, handover: plan.handover, home: plan.home, holds, inUse: true, plan }));
  $("plan-heading").textContent = plan && !draft ? "Your handover" : "Handover plan";
  document.body.classList.toggle("has-plan", Boolean(plan));
  if (!views.length) views.push(h("p", { class: "empty" }, "No plan yet. When a dome answers, who observes when appears here."));
  fill($("plan-body"), views);
}

/* ---------- draw what changed ---------- */

let seen = {};

function draw() {
  const state = store.getState();
  const was = seen;
  seen = { home: state.home, search: state.search, selected: state.selected, asks: JSON.stringify(state.asks), handover: state.handover, plan: state.plan, holds: state.holds };
  const changed = (...keys) => keys.some((k) => was[k] !== seen[k]);
  if (changed("home")) {
    drawHome(state.home);
    recount(state.home, !was.home).catch(console.error);
    if (page.map) page.map.darkAlt = state.home.maxSunAltDeg;
  }
  if (changed("search", "home")) drawResults(state);
  if (changed("search", "home", "selected")) markChosen(state);
  if (changed("selected")) {
    const before = page.now;
    stopPlaying();
    if (state.selected) {
      const [from, to] = [ms(state.selected.window.start), ms(state.selected.window.end)];
      const track = api.nightTrack(state.selected.transitId);
      const first = Math.min(from, track[0]?.ms ?? from);
      const last = Math.max(to, track.at(-1)?.ms ?? to);
      // Open where home loses the star, which is the moment this page is about.
      const cut = (state.selected.homeSegments || []).map((s) => ms(s.end)).find((e) => e < to);
      setRange(first, last, cut ? cut - 5 * MIN : ms(state.selected.mid));
    } else {
      setRange(Date.now(), Date.now() + 1440 * MIN, Date.now());
    }
    turnFrom(before);
    $("scrub-label").textContent = state.selected ? `Drag through ${state.selected.planet}'s window` : "Drag to move the night";
  }
  if (changed("selected", "handover", "home", "asks")) drawTransit(state);
  if (changed("selected", "asks", "handover")) drawAsks(state);
  if (changed("handover", "plan", "selected", "home", "holds")) drawPlan(state);
  if (changed("selected", "handover")) drawScrubLegs(state);
  drawTime();
}

function drawPartnerLinks() {
  $("agents-domes").replaceChildren(...page.partners.map((p) => h("li", {}, h("b", {}, `${shortName(p.label)} desk`), h("span", {}, new URL(p.origin).host))), h("li", {}, h("b", {}, HOLOVESSEL.label), h("span", {}, `${new URL(HOLOVESSEL.origin).host}, by another team`)));
  $("partner-links").replaceChildren(...page.partners.map((p) => h("li", {}, h("a", { href: `${p.origin}/` }, p.label), p.demo ? " (demo)" : "")), h("li", {}, h("a", { href: HOLOVESSEL.page }, HOLOVESSEL.label), " (by another team)"));
}

/** Say where the numbers come from, in the archive's own words when the data file has them. */
function drawCredit(planets) {
  if (planets.acknowledgement) $("planet-credit").textContent = `${planets.acknowledgement} Snapshot of ${planets.retrieved}, DOI ${planets.doi}.`;
}

const readJson = async (path) => {
  const response = await fetch(new URL(path, import.meta.url));
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  return response.json();
};

async function start() {
  addEventListener("click", (event) => { if (event.target.closest?.('a[href^="#"]')) glide(); }, true);
  $("scrub").addEventListener("input", () => { stopPlaying(); page.now = page.start + Number($("scrub").value) * MIN; drawTime(); });
  $("scrub-play").addEventListener("click", play);
  $("home-form").addEventListener("submit", submitHome);
  $("home-place").addEventListener("change", pickPlace);
  $("count-place").addEventListener("change", () => { $("home-place").value = $("count-place").value; pickPlace(); });
  $("search-form").addEventListener("submit", submitSearch);
  $("ask-all").addEventListener("click", askAll);
  setRange(Date.now(), Date.now() + 1440 * MIN, Date.now());

  const land = readJson("./data/land.json").catch((error) => { console.error(error); return []; });
  page.map = new NightMap($("map"), await land);
  try {
    await api.ready();
    page.partners = api.getPartners();
    page.places = api.getPlaces();
  } catch (error) {
    console.error(error);
    $("results-status").textContent = "Nothing to search yet.";
    return show($("fatal"), "The planet and place lists did not load, so the planner cannot run. Check your connection and reload the page.");
  }
  fillPlaces();
  drawPartnerLinks();
  startJoin({ partners: page.partners, shortName });
  readJson("./data/planets.json").then(drawCredit, () => {});
  store.subscribe(draw);
  draw();
  if (store.getState().search.status === "idle") {
    await runSearch();
    await openBest();
  }
}

start();
