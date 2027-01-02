// A second opinion on the one claim a handover rests on: that it is dark at each dome while it
// observes. Holovessel, a site by another team, works out the sky with other software. It gets
// a dome's public position and a time, never the visitor's. Nothing here depends on its answer.
import { parseUtc, sunAltitude } from "../sky/index.js";
import { text, within } from "./ask.js";

export const HOLOVESSEL = {
  label: "Holovessel", origin: "https://aphrogenes.com", page: "https://aphrogenes.com/holovessel/",
  mcp: "https://aphrogenes.com/holovessel/mcp", tool: "sky_now",
};
/** Holovessel adds the bending of light by air, up to 0.7°. A gap above this is a disagreement. */
export const AGREE_DEG = 1;
const ANSWER_MS = 25000;
const round = (value) => Number(value.toFixed(1));

/**
 * What to ask about a handover: for each dome, the moment of its part when the Sun is highest.
 * At night the Sun sinks and then climbs, so that is always the start or the end.
 */
export function skyChecks(handover, partners) {
  return handover.legs.filter((leg) => leg.observer !== "home").flatMap((leg) => {
    const dome = partners.find((p) => p.id === leg.observer);
    if (!dome) return [];
    const sunAt = (time) => sunAltitude(parseUtc(time), dome.latDeg, dome.lonDeg);
    const time = sunAt(leg.start) > sunAt(leg.end) ? leg.start : leg.end;
    return [{
      partnerId: dome.id, label: dome.label, sunDeg: round(sunAt(time)), darkBelowDeg: dome.maxSunAltDeg,
      ask: { time, latitude: dome.latDeg, longitude: dome.lonDeg },
    }];
  });
}

/** The question in words, for the visitor to read before it is sent. */
export const skyQuestion = ({ ask }) => `How high are the Sun and the Moon at latitude ${ask.latitude}, longitude ${ask.longitude}, at ${ask.time.replace("T", " ").replace("Z", "")} UTC?`;

const isAngle = (value) => Number.isFinite(value) && value >= -90 && value <= 90;

/** Compare one reply with this page's own sum. The reply is data: only its numbers are used. */
export function compareSky(check, reply) {
  let sky = reply;
  if (typeof reply === "string") try { sky = JSON.parse(reply); } catch { sky = null; }
  const theirs = sky?.sun?.altitude;
  if (sky?.ok === false || !isAngle(theirs)) return { ...check, status: "failed", reason: `${HOLOVESSEL.label} sent an answer this page cannot read.` };
  const moon = isAngle(sky.moon?.altitude) && sky.moon.illuminated >= 0 && sky.moon.illuminated <= 100
    ? { altDeg: round(sky.moon.altitude), litPct: Math.round(sky.moon.illuminated) } : null;
  return { ...check, status: "answered", theirSunDeg: round(theirs), agrees: Math.abs(theirs - check.sunDeg) <= AGREE_DEG, moon };
}

/**
 * Ask Holovessel every question of `checks` at once. Call it only after the visitor agreed.
 * Never throws: a question without an answer comes back as failed. `loadClient` is for tests.
 */
export async function askSky(checks, { signal, loadClient = () => import("../runtime/mcp.js") } = {}) {
  const late = `${HOLOVESSEL.label} did not answer within ${ANSWER_MS / 1000} seconds.`;
  let opening;
  const client = () => (opening ??= loadClient().then(({ McpClient }) => new McpClient({ url: HOLOVESSEL.mcp })));
  return Promise.all(checks.map(async (check) => {
    try {
      const ask = async () => compareSky(check, await (await client()).callTool(HOLOVESSEL.tool, check.ask));
      // A busy server can send an error in place of an answer. The question is only read, so asking again is safe.
      return await within(ask().then((first) => (first.status === "failed" ? ask() : first)), ANSWER_MS, signal, late);
    } catch (error) {
      const known = error instanceof Error && error.message === late ? late : `${HOLOVESSEL.label} could not be reached.`;
      return { ...check, status: "failed", reason: text(known) };
    }
  }));
}
