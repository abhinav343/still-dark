// The planner's operations, as actions the agents can call on this page. The runtime loads
// this module through agent-manifest.json. Each action calls the same planner functions as
// the page's buttons. No result holds the home coordinates.
import * as api from "./planner/api.js";
import { partnerLinks, publicState, readSpecs } from "./planner/action-specs.js";
import { localSpan } from "./planner/labels.js";
import { EXAMPLE_HOME, store } from "./planner/store.js";

/** Agents learn that the example home is an example. They never learn the name of a real one. */
const homeLabel = ({ label }) => (label === EXAMPLE_HOME.label ? label : "the visitor's telescope");
const homeZone = () => store.getState().home.timeZone;
const withLocal = (transit) => ({ ...transit, window: { ...transit.window, local: localSpan(transit.window, homeZone()) } });

function getNightState() {
  const { home, plan } = store.getState();
  const shared = publicState(api.getPartners(), home.lonDeg);
  return {
    ...shared,
    home: { label: homeLabel(home), minAltDeg: home.minAltDeg },
    limits: { ...shared.limits, maxSunAltDeg: home.maxSunAltDeg },
    plan: plan && { transitId: plan.transit.transitId, planet: plan.transit.planet, window: withLocal(plan.transit).window, handover: plan.handover },
  };
}

function findTransits(args) {
  const found = api.lookUp(args);
  return found.ok ? { ...found, transits: found.transits.map(withLocal) } : found;
}

async function getTransit({ transitId }) {
  const transit = api.getTransit(transitId);
  if (transit.ok === false) return transit;
  const cloud = await api.homeCloud(transitId);
  return {
    ...withLocal(transit),
    homeCloudPct: cloud.pct, weatherSource: cloud.source,
    partnerRequest: api.partnerQuestion(transitId).text,
    partners: partnerLinks(api.getPartners()),
  };
}

function stitchHandover({ transitId, answers }) {
  const handover = api.stitchFor(transitId, answers);
  if (handover.ok === false) return handover;
  const transit = api.getTransit(transitId);
  return { ...handover, window: withLocal(transit).window };
}

/** The saved plan names the place it was made for. That stays on the page. */
function usePlan(choice) {
  const { plan, ...result } = api.usePlan(choice);
  if (!plan) return result;
  const { home, ...shared } = plan;
  return { ...result, plan: shared };
}

export async function registerActions(actions) {
  await api.ready();
  const reads = readSpecs(api.getPartners());
  actions.register({
    name: "get_night_state",
    description: "Read today's date with the next days, the home telescope's name and limits, the partner domes with links and whether they are demos, and the plan now on the page. Call it first in every turn that needs a date, a partner or the plan. The home position is private and is not included. Changes nothing.",
    effect: "read",
    inputSchema: { type: "object", additionalProperties: false, properties: {} },
    execute: getNightState,
  });
  actions.register({ ...reads.find_transits, execute: findTransits });
  actions.register({ ...reads.get_transit, execute: getTransit });
  actions.register({ ...reads.stitch_handover, execute: stitchHandover });
  actions.register({
    name: "second_opinion",
    description: "Ask Holovessel, a site by another team, to work out with its own software how high the Sun is at each dome of a handover, at the brightest moment of its part. Call it only when the visitor wants a second opinion or a double-check. The browser shows them the exact questions and asks first. They hold the domes' public positions, never the visitor's. For each dome, sunDeg is this page's height of the Sun and theirSunDeg is Holovessel's. agrees allows 1 degree, because only Holovessel counts the bending of light by air. moon gives the Moon's height and how much of it is lit. A dome with status failed got no answer, and the handover does not depend on it.",
    // Nothing that was sent can be called back, so the browser asks the visitor first.
    effect: "irreversible",
    inputSchema: {
      type: "object", additionalProperties: false, required: ["handoverId"],
      properties: { handoverId: { type: "string", minLength: 3, maxLength: 40, description: "The handoverId, copied exactly." } },
    },
    execute: ({ handoverId }) => api.secondOpinion(handoverId),
  });
  actions.register({
    name: "use_plan",
    description: "Put a finished handover on the page as the visitor's plan, replacing any plan there. Call it only when the visitor asks for it. The browser asks them to confirm. It books nothing at any observatory. Returns the plan, or ok false with a reason.",
    effect: "irreversible",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["transitId", "handoverId"],
      properties: {
        transitId: { type: "string", minLength: 3, maxLength: 80, description: "The transitId of the handover." },
        handoverId: { type: "string", minLength: 3, maxLength: 40, description: "The handoverId that handover_desk gave, copied exactly." },
      },
    },
    execute: usePlan,
  });
}
