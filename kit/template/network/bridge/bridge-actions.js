// The actions this dome shares with other agent sites. The bridge loads this module on this
// dome's own origin: in a hidden frame for the two reads, which any site may use, and in a
// window the visitor sees for the hold, which only the sites in dome.json may ask for.
import { SPECS } from "../action-specs.js";
import { checkHold, checkWindow, describeDome, holds, loadDome } from "../dome-logic.js";

async function holdInWindow(dome, args) {
  const check = checkHold(dome, args);
  if (!check.ok) return check;
  const { showHoldForm } = await import("../hold-view.js");
  const { raDeg, decDeg, start, end } = args;
  const { confirmed, contact } = await showHoldForm({ dome, request: { raDeg, decDeg, start, end } });
  if (!confirmed) return { ok: false, reason: "The visitor chose not to hold the time. Nothing was held." };
  // Another window may have taken the time while this form was open.
  const again = checkHold(dome, args);
  // The contact name stays in this browser. Only the reference and the times go back.
  return again.ok ? holds.add({ raDeg, decDeg, start, end, contact }) : again;
}

export async function registerActions(actions) {
  const dome = await loadDome();
  const anySite = { availability: "bridge", callerOrigins: ["*"] };
  actions.register({ ...SPECS.get_dome, ...anySite, execute: () => describeDome(dome) });
  actions.register({ ...SPECS.check_window, ...anySite, execute: (args) => checkWindow(dome, args) });
  actions.register({
    ...SPECS.hold_time,
    availability: "bridge",
    callerOrigins: dome.holdCallers ?? [],
    confirmsInWindow: true,
    execute: (args) => holdInWindow(dome, args),
  });
}
