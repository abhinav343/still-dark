// Writes a plan as a calendar file (iCalendar, RFC 5545): one entry for each observer's leg.
import { parseUtc } from "../sky/index.js";

const stamp = (ms) => `${new Date(ms).toISOString().slice(0, 19).replace(/[-:]/g, "")}Z`;
const escape = (value) => String(value).replace(/[\\;,]/g, "\\$&").replace(/\r?\n/g, "\\n");

/** Lines may be at most 75 bytes long. Longer ones go on, after a line break and a space. */
function fold(line) {
  const parts = [""];
  let size = 0;
  for (const char of line) {
    const bytes = new TextEncoder().encode(char).length;
    if (size + bytes > 74) { parts.push(""); size = 0; }
    parts[parts.length - 1] += char;
    size += bytes;
  }
  return parts.join("\r\n ");
}

/** `nameOf(observer)` gives the label of "home" or a partner id. */
export function toCalendar({ transit, handover, createdAt }, nameOf) {
  const facts = `Mid-transit ${transit.mid}. Star ${transit.star}, V ${transit.vmag}, RA ${transit.ra}, Dec ${transit.dec}, depth ${transit.depthPct}%.`;
  const entries = handover.legs.flatMap((leg, i) => [
    "BEGIN:VEVENT",
    `UID:${handover.handoverId}-${i + 1}-${transit.transitId.replace("@", "-")}@still-dark`,
    `DTSTAMP:${stamp(Date.parse(createdAt))}`,
    `DTSTART:${stamp(parseUtc(leg.start))}`,
    `DTEND:${stamp(parseUtc(leg.end))}`,
    `SUMMARY:${escape(`${transit.planet}: ${nameOf(leg.observer)}`)}`,
    `DESCRIPTION:${escape(`${facts} The plan covers ${handover.coveragePct}% of the window. It cannot promise clear sky.`)}`,
    "END:VEVENT",
  ]);
  return `${["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Still Dark//Handover plan//EN", "CALSCALE:GREGORIAN", ...entries, "END:VCALENDAR"].map(fold).join("\r\n")}\r\n`;
}
