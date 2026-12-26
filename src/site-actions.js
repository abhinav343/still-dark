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
