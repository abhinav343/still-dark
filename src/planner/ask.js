// Asks one partner dome one question, without an AI model: the page calls the dome's own
// check through the action bridge that the dome's agents use. Every outcome comes back as
// a DomeAnswer; nothing here throws.
import { parseUtc, toIsoMinute } from "../sky/index.js";

const MANIFEST_MS = 8000;
const ANSWER_MS = 35000;
const MAX_MANIFEST_CHARS = 200000;
const MAX_SEGMENTS = 20;
const MAX_REASONS = 8;
const MAX_TEXT = 300;

const answerOf = (partner, status, extra) => ({
  partnerId: partner.id, status, canHelp: false, segments: [], reasons: [], cloudPct: null, weatherSource: null, reason: null, ...extra,
});

export const text = (value) => String(value).replace(/\s+/g, " ").trim().slice(0, MAX_TEXT);

/** Keep only what the contract allows from a partner's reply. Its text is data, never code. */
export function readAnswer(partner, value) {
  if (!value || typeof value !== "object" || typeof value.canHelp !== "boolean" || !Array.isArray(value.segments)) {
    return answerOf(partner, "failed", { reason: `${partner.label} sent an answer this page cannot read.` });
  }
  const segments = value.segments.slice(0, MAX_SEGMENTS).map((s) => ({ startMs: parseUtc(s?.start), endMs: parseUtc(s?.end) }));
  if (segments.some((s) => !(s.endMs > s.startMs))) {
    return answerOf(partner, "failed", { reason: `${partner.label} sent times this page cannot read.` });
  }
  const reasons = Array.isArray(value.reasons) ? value.reasons.filter((r) => typeof r === "string").slice(0, MAX_REASONS).map(text) : [];
  const cloud = value.cloudPct;
  return answerOf(partner, "answered", {
    canHelp: value.canHelp && segments.length > 0,
    segments: segments.map((s) => ({ start: toIsoMinute(s.startMs), end: toIsoMinute(s.endMs) })),
    reasons,
    cloudPct: Number.isFinite(cloud) && cloud >= 0 && cloud <= 100 ? Math.round(cloud) : null,
    weatherSource: typeof value.weatherSource === "string" ? text(value.weatherSource) : null,
  });
}

/** Settle with `work`, or reject when time runs out or the visitor stops it. */
export function within(work, ms, signal, late) {
  return new Promise((resolve, reject) => {
    const stop = () => reject(new Error("The question was stopped."));
    const timer = setTimeout(() => reject(new Error(late)), ms);
    const done = (settle) => (value) => { clearTimeout(timer); signal?.removeEventListener("abort", stop); settle(value); };
    signal?.addEventListener("abort", stop, { once: true });
    if (signal?.aborted) stop();
    work.then(done(resolve), done(reject));
  });
}

async function readManifest(partner, signal) {
  const controller = new AbortController();
  const stop = () => controller.abort();
  signal?.addEventListener("abort", stop, { once: true });
  const late = `${partner.label} did not answer within ${MANIFEST_MS / 1000} seconds.`;
  try {
    return await within((async () => {
      let response;
      try {
        response = await fetch(`${partner.origin}/agent-manifest.json`, { redirect: "error", credentials: "omit", referrerPolicy: "no-referrer", signal: controller.signal });
      } catch { throw new Error(`${partner.label} could not be reached.`); }
      if (!response.ok) throw new Error(`${partner.label} answered with an error (${response.status}).`);
      const body = await response.text();
      try {
        if (body.length > MAX_MANIFEST_CHARS) throw new Error("too long");
        return JSON.parse(body);
      } catch { throw new Error(`${partner.label} published a site description this page cannot read.`); }
    })(), MANIFEST_MS, signal, late);
  } finally {
    stop();
    signal?.removeEventListener("abort", stop);
  }
}

/** Bridges found so far, by partner id. A hold must open its window at once after a press. */
const bridges = new Map();

/** The address of a dome's bridge, from the description its site publishes. */
export async function bridgeOf(partner, signal) {
  if (bridges.has(partner.id)) return bridges.get(partner.id);
  const manifest = await readManifest(partner, signal);
  const names = Array.isArray(manifest?.networks) ? manifest.networks.map((n) => n?.name) : [];
  const usable = names.includes(partner.id) && manifest.actions?.version === 1 && typeof manifest.actions.bridge === "string";
  const url = usable ? new URL(manifest.actions.bridge, `${partner.origin}/`) : null;
  // The bridge must be on the dome's own origin, whatever its description says.
  if (url?.origin !== partner.origin) throw new Error(`${partner.label} does not publish a bridge this page can use.`);
  bridges.set(partner.id, url.href);
  return url.href;
}

/**
 * Ask a dome whether it can observe one window.
 *
 * `question` is { text, args }: the words shown on the consent card, and the same facts as
 * arguments. `onConsent({ partnerId, label, origin, text })` resolves true to go ahead; the
 * dome is not contacted in any way before that. `loadTransport` is replaced in tests.
 */
export async function askDome(partner, question, { onConsent, onAsking, signal, loadTransport = () => import("../runtime/action-transport.js") } = {}) {
  let client = null;
  const dispose = () => client?.dispose();
  try {
    const { id: partnerId, label, origin } = partner;
    const agreed = !signal?.aborted && typeof onConsent === "function"
      && await onConsent({ partnerId, label, origin, text: question.text }) === true;
    if (!agreed || signal?.aborted) return answerOf(partner, "declined", { reason: `Nothing was sent to ${label}.` });
    onAsking?.();

    const bridge = await bridgeOf(partner, signal);
    const { ActionBridgeClient } = await loadTransport();
    let over = false;
    const connect = async () => {
      client = new ActionBridgeClient(bridge, label);
      await client.connect(false, signal);
    };
    signal?.addEventListener("abort", dispose, { once: true });
    const reply = await within((async () => {
      // A busy computer can miss the bridge's 10 second limit for opening. The question has
      // not been sent by then, so opening it once more is safe.
      try { await connect(); } catch (error) {
        dispose();
        if (over || signal?.aborted) throw error;
        await connect();
      }
      return client.request("execute", { name: "check_window", args: question.args, requestId: crypto.randomUUID(), slyData: {} });
    })(), ANSWER_MS, signal, `${label} did not answer within ${ANSWER_MS / 1000} seconds.`).finally(() => { over = true; });
    return readAnswer(partner, reply);
  } catch (error) {
    const known = error instanceof Error && error.message ? text(error.message) : "Something went wrong.";
    return answerOf(partner, "failed", { reason: known.includes(partner.label) ? known : `${partner.label}: ${known}` });
  } finally {
    signal?.removeEventListener("abort", dispose);
    dispose();
  }
}
