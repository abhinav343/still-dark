// This dome's operations, as actions its own assistant can call on this page.
import { SPECS } from "./action-specs.js";
import { checkHold, checkWindow, describeDome, holds, loadDome } from "./dome-logic.js";

export async function registerActions(actions) {
  const dome = await loadDome();
  actions.register({ ...SPECS.get_dome, execute: () => describeDome(dome) });
  actions.register({ ...SPECS.check_window, execute: (args) => checkWindow(dome, args) });
  actions.register({
    ...SPECS.hold_time,
    // The page's dialog has already shown these details and asked the visitor.
    execute(args) {
      const check = checkHold(dome, args);
      return check.ok ? holds.add(args) : check;
    },
  });
}
