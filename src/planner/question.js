// The one question a partner gets, as words and as arguments. Both carry the same rounded
// numbers, so asking through an agent and asking without one give the same answer.

const dateAndTime = (iso) => iso.replace("T", " ").replace("Z", "");

/** Takes a transit's detail. The words stay under 140 characters and never say who or where the visitor is. */
export function partnerQuestionFor({ ra, dec, vmag, depthPct, window: { start, end } }) {
  const args = {
    raDeg: Number(ra.toFixed(3)), decDeg: Number(dec.toFixed(3)),
    vmag: Number(vmag.toFixed(1)), depthPct: Number(depthPct.toFixed(depthPct < 1 ? 2 : 1)),
    start, end,
  };
  return {
    text: `RA ${args.raDeg} Dec ${args.decDeg}, V ${args.vmag}, depth ${args.depthPct}%. Can you observe ${dateAndTime(start)} to ${dateAndTime(end)} UTC?`,
    args,
  };
}
