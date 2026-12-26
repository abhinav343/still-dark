// Asks one dome to hold time, without an AI model. The dome opens its own window, where the
// visitor decides. This page gets back only a reference and the times, or a reason.
import { parseUtc, toIsoMinute } from "../sky/index.js";
import { bridgeOf, text } from "./ask.js";

const OPEN_MS = 30000;
const WINDOW = "popup,width=700,height=720";

const held = (status, extra) => ({ status, reference: null, reason: null, ...extra });

// The chat sets how windows open in its own copy of the transport. A copy under another
// address keeps the two apart, so a hold from the page never waits for a press in the chat.
const loadOwnTransport = () => import("../runtime/action-transport.js?page");

/**
 * Hold { raDeg, decDeg, start, end } at a dome. Call it straight from the visitor's press,
 * or the browser blocks the window. Resolves with { status, reference, reason }, where status
 * is "held", "refused" (nothing was held) or "unknown". Never throws.
 */
export async function holdAtDome(partner, args, { signal, openWindow = (url) => window.open(url, "_blank", WINDOW), loadTransport = loadOwnTransport } = {}) {
  const { label } = partner;
  let popup = null;
  let client = null;
  let sent = false;
  try {
    const bridge = await bridgeOf(partner, signal);
    popup = openWindow(bridge);
    if (!popup) return held("refused", { reason: `The browser blocked ${label}'s window. Allow popups for this page, then try again.` });
    const { ActionBridgeClient, setActionWindowPrompt } = await loadTransport();
    setActionWindowPrompt(async () => popup);
    client = new ActionBridgeClient(bridge, label);
    let timer;
    const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${label}'s window did not open in time.`)), OPEN_MS); });
    await Promise.race([client.connect(true, signal), late]).finally(() => clearTimeout(timer));
    sent = true;
    const reply = await client.request("execute", { name: "hold_time", args, requestId: crypto.randomUUID(), slyData: {} });
    if (reply?.ok === false) return held("refused", { reason: text(reply.reason || `${label} did not hold the time.`) });
    const [start, end] = [parseUtc(reply?.start), parseUtc(reply?.end)];
    if (typeof reply?.reference !== "string" || !reply.reference || !(end > start)) throw new Error("unreadable");
    return held("held", { reference: text(reply.reference).slice(0, 40), start: toIsoMinute(start), end: toIsoMinute(end) });
  } catch (error) {
    // The dome's bridge says so itself when it turned the request away before the visitor saw it.
    if (sent && /not exposed to this caller/i.test(error?.message)) return held("refused", { reason: `${label} does not take holds from this site. Nothing was held.` });
    if (sent && !/action not started/i.test(error?.message)) return held("unknown", { reason: `${label}'s window closed before it finished. Check the dome's own page before you try again.` });
    return held("refused", { reason: `${text(error?.message || "Something went wrong.")} Nothing was held.` });
  } finally {
    client?.dispose();
    popup?.close?.();
  }
}
