// The model behind the chat when a visitor brings no key. It is the only part of Still Dark that
// runs on a server: a Cloudflare Pages Function, at /llm/ on the planner's own address. It uses
// Workers AI on the free plan, which stops with an error at its daily limit and never charges.
// It answers only this project's own agents, and keeps and logs nothing of what is said there.

const ROUTE = "/llm/v1/chat/completions";
const MODEL = "@cf/google/gemma-4-26b-a4b-it";
const MAX_REPLY_TOKENS = 1500;
const MAX_BODY_CHARS = 120000;
const MAX_MESSAGES = 80;
const MAX_TOOLS = 12;
/** One full handover takes about 17 calls, so this is about eight of them. */
const MAX_CALLS = 140;
const WINDOW_MS = 60 * 60 * 1000;

/** How the instructions of this project's agents begin. Anything else is turned away. */
export const OUR_AGENTS = [
  "You are the assistant on the Still Dark website.",
  "You ask partner observatories to share a transit.",
  "You answer for the observatory ",
];

const OWN_KEY = "The planner above still works. To keep chatting, add your own key in \"AI model settings and key\".";
const SAY = {
  busy: "The free model is busy. Wait a minute, then send your message again.",
  daily: `Today's free chat on this site is used up. It starts again at 00:00 UTC. ${OWN_KEY}`,
  visitor: `You have used this hour's share of the free chat. ${OWN_KEY}`,
  large: "This chat is too long for the free model. Press \"New chat\" and ask again.",
  foreign: "This model only answers Still Dark's own agents.",
  broken: `The free model did not answer. Send your message again. ${OWN_KEY}`,
};

// The runtime shows a plain-text refusal to the visitor as it is written.
const refuse = (status, text) => new Response(text, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

// Kept in memory only, and lost when Cloudflare moves the function. The daily limit is the hard one.
const visitors = new Map();

function overLimit(visitor, now) {
  for (const [key, entry] of visitors) if (now - entry.since > WINDOW_MS) visitors.delete(key);
  const entry = visitors.get(visitor) ?? { since: now, calls: 0 };
  entry.calls += 1;
  visitors.set(visitor, entry);
  return entry.calls > MAX_CALLS;
}

const isOurs = (messages) => messages[0]?.role === "system" && typeof messages[0].content === "string"
  && OUR_AGENTS.some((start) => messages[0].content.includes(start));

async function answer(request, env) {
  const text = await request.text();
  if (text.length > MAX_BODY_CHARS) return refuse(413, SAY.large);
  let body;
  try { body = JSON.parse(text); } catch { return refuse(400, SAY.foreign); }
  const { messages, tools } = body ?? {};
  if (!Array.isArray(messages) || !isOurs(messages) || (tools !== undefined && !Array.isArray(tools))) return refuse(403, SAY.foreign);
  if (messages.length > MAX_MESSAGES || (tools?.length ?? 0) > MAX_TOOLS) return refuse(413, SAY.large);
  if (overLimit(request.headers.get("CF-Connecting-IP") ?? "unknown", Date.now())) return refuse(429, SAY.visitor);
  try {
    // The model, the length of a reply and the settings are fixed here, whatever the request says.
    const stream = await env.AI.run(MODEL, {
      messages, ...(tools?.length ? { tools, tool_choice: "auto" } : {}),
      stream: true, max_tokens: MAX_REPLY_TOKENS, temperature: 0.2, chat_template_kwargs: { enable_thinking: false },
    });
    return new Response(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-store" } });
  } catch (error) {
    const said = String(error?.message ?? error);
    // Only Cloudflare's own error, never the chat.
    console.error("Workers AI:", said.slice(0, 200));
    if (/3036|daily free allocation/i.test(said)) return refuse(429, SAY.daily);
    if (/3040|capacity|429/i.test(said)) return refuse(429, SAY.busy);
    return refuse(502, SAY.broken);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/llm/")) return env.ASSETS.fetch(request);
    if (url.pathname !== ROUTE) return refuse(404, "Not found.");
    if (request.method !== "POST") return refuse(405, "Use POST.");
    // Browsers always name the page that sends a POST. This one answers only its own.
    if (request.headers.get("Origin") !== url.origin) return refuse(403, SAY.foreign);
    return answer(request, env);
  },
};
