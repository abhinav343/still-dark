// The reads this planner shares with other agent sites. The bridge loads this module in a
// hidden frame on this site's origin. No visitor's home is known or read here: transits are
// described by what the partner domes can cover between them.
import { partnerLinks, publicState, readSpecs } from "../planner/action-specs.js";
import { loadPartners, loadPlanets } from "../planner/data.js";
import { partnerQuestionFor } from "../planner/question.js";
import { describeDetail, eventFromId, findTransits } from "../planner/search.js";
import { stitch } from "../planner/stitch.js";

const NO_TRANSIT = { ok: false, reason: "There is no transit with that id. Search again and use an id from the results.", field: "transitId" };

export async function registerActions(actions) {
  const [planets, partners] = await Promise.all([loadPlanets(), loadPartners()]);
  const reads = {
    get_night_state: {
      name: "get_night_state",
      description: "Read today's date with the next days, the search limits, and the partner domes with links and whether they are demos. No home telescope is known here. Call it first when a date is needed. Changes nothing.",
      effect: "read",
      inputSchema: { type: "object", additionalProperties: false, properties: {} },
    },
    ...readSpecs(partners),
  };
  const detailOf = (transitId) => {
    const event = eventFromId(planets, transitId);
    return event && describeDetail(event, null);
  };
  const execute = {
    get_night_state: () => publicState(partners),
    find_transits(args) {
      const { reason, field, options, ...found } = findTransits(planets, null, { ...args, partners });
      return reason ? { ok: false, reason, field } : { ok: true, ...found };
    },
    get_transit({ transitId }) {
      const transit = detailOf(transitId);
      return transit ? { ...transit, partnerRequest: partnerQuestionFor(transit).text, partners: partnerLinks(partners) } : NO_TRANSIT;
    },
    stitch_handover({ transitId, answers }) {
      const transit = detailOf(transitId);
      return transit ? stitch(transit, [], answers, partners) : NO_TRANSIT;
    },
  };
  for (const [name, run] of Object.entries(execute)) {
    actions.register({ ...reads[name], availability: "bridge", callerOrigins: ["*"], execute: run });
  }
}
