// The descriptions and input rules of the reads that both this page's own actions and the
// bridge to other sites offer, so one set of instructions fits both.
import { nextDates } from "./labels.js";
import { BASELINE_MIN, LIMITS } from "./search.js";
import { MIN_OVERLAP_MIN } from "./stitch.js";

const utcTime = (what) => ({ type: "string", minLength: 16, maxLength: 24, description: `${what}, UTC, such as 2027-01-14T21:35Z.` });

const transitId = { type: "string", minLength: 3, maxLength: 80, description: "A transitId from website_find_transits, copied exactly." };

export function readSpecs(partners) {
  return {
    find_transits: {
      name: "find_transits",
      description: "List planet transits in a range of nights, best first: up to 12, and the total count. Each has a transitId, the window needed (the transit plus an hour on each side), how much of it can be seen and why the rest cannot. reachPct is the percent that could be covered if home and every partner observed, going by the sky alone; no partner has been asked yet. If none are found, note names the limit that removed the most. Changes nothing.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["fromDate", "nights", "show"],
        properties: {
          fromDate: { type: "string", format: "date", description: "The first night, by its evening date, as YYYY-MM-DD. For tonight or a weekday, take the date from website_get_night_state when you have it." },
          nights: { type: "integer", minimum: 1, maximum: LIMITS.maxNights, description: "How many nights." },
          show: { type: "string", enum: ["all", "need_partner", "complete"], description: "need_partner: only partly visible. complete: the whole window is visible." },
          maxVmag: { type: "number", minimum: 1, maximum: 20, description: "Faintest star, V magnitude, only if the visitor gave one." },
          minDepthPct: { type: "number", minimum: 0, maximum: 50, description: "Smallest dip in percent, only if the visitor gave one." },
        },
      },
    },
    get_transit: {
      name: "get_transit",
      description: "Read one transit in full: position, start, middle and end, the parts that cannot be seen, Moon, cloud, timing uncertainty and the paper it comes from. partnerRequest is the exact text to send to a partner. partners gives each partner's id, name and link. Changes nothing.",
      effect: "read",
      inputSchema: { type: "object", additionalProperties: false, required: ["transitId"], properties: { transitId } },
    },
    stitch_handover: {
      name: "stitch_handover",
      description: "Check the partners' answers against the sky and join them into one handover: who observes when, percent covered, gaps, shared minutes at each handover, and a check of each partner. Call it once, after the partners answered. An answer with agrees false was left out. Under 20 shared minutes is too few. notes, when given, say which time was left out because the visitor already holds it for another star. Returns the handoverId. Changes nothing.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["transitId", "answers"],
        properties: {
          transitId,
          answers: {
            type: "array", minItems: 1, maxItems: 8,
            description: "One entry for each partner that answered. Leave out partners that did not.",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["partnerId", "segments"],
              properties: {
                partnerId: { type: "string", ...(partners.length ? { enum: partners.map((p) => p.id) } : {}), description: "The partner's id." },
                segments: {
                  type: "array", maxItems: 20,
                  description: "The times the partner offers, copied exactly. Empty if it cannot help.",
                  items: { type: "object", additionalProperties: false, required: ["start", "end"], properties: { start: utcTime("Start"), end: utcTime("End") } },
                },
                cloudPct: { type: "number", minimum: 0, maximum: 100, description: "The cloud percentage the partner gave. Leave out if it gave none." },
              },
            },
          },
        },
      },
    },
  };
}

/** What any agent may know before it searches: the dates, the limits and the partners. Nothing about home. */
export function publicState(partners, lonDeg = 0) {
  const [today, ...later] = nextDates(LIMITS.maxNights, lonDeg);
  return {
    today,
    nextDates: later,
    limits: { maxNights: LIMITS.maxNights, faintestVmag: LIMITS.maxVmag, minDepthPct: LIMITS.minDepthPct, baselineMin: BASELINE_MIN, minOverlapMin: MIN_OVERLAP_MIN },
    partners: partnerLinks(partners),
  };
}

/** What an agent may know about each partner: its page, not its coordinates. */
export const partnerLinks = (partners) => partners.map(({ id, label, demo, area, origin }) => ({ id, label, demo, area, url: `${origin}/` }));
