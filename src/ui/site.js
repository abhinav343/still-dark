// Mounts the assistant in the page and words its questions to the visitor. The planner
// does not depend on this file: when the runtime cannot load, the page still works.
import * as api from "./planner/api.js";
import { skyQuestion } from "./planner/second-look.js";

const clock = (iso) => iso.slice(11, 16);
const spell = (iso) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short", year: "numeric" }).format(new Date(iso));

/** Boots the browser runtime and shows the page's own dialog before an action that changes the page. */
export class AssistantMount {
  static GREETING = "I can find transits your telescope only half sees, ask the domes for the rest, and put a handover on this page. Try: which transits this week need a partner?";

  static DIALOGS = {
    use_plan: {
      title: "Put this plan on the page?",
      sentence: "The handover section will show this plan, ready to save or print. It replaces any plan already there. No telescope is booked.",
      confirm: "Use this plan",
      decline: "Don't use it",
    },
    second_opinion: {
      title: "Ask Holovessel?",
      sentence: "Holovessel, at aphrogenes.com, is a site by another team. It works out the sky with its own software. It would get only the questions below, with the domes' public positions, not yours.",
      confirm: "Ask",
      decline: "Don't ask",
    },
  };

  static NO_KEY = "The planner above works without a key. The chat needs one. Open \"AI model settings and key\" below to add yours.";

  static FREE = "The chat is ready and needs no key. It uses a free model with a daily limit that all visitors share.";

  /** Offered when OpenRouter's usual free model is busy. NVIDIA keeps what is typed there, so the visitor decides. */
  static SPARE = {
    model: "nvidia/nemotron-3.5-super-vl:free",
    offer: "OpenRouter's free model is busy. You can wait a minute and send your message again, or use NVIDIA's free model. NVIDIA logs what is sent there, including this page's results, and may use it to improve its products, so leave out personal details. The page loads again and keeps that model until you change it in the settings below.",
    button: "Use NVIDIA's free model",
    inUse: "The assistant is connected to this page and uses NVIDIA's free model, which logs what is sent to it. To change it, open \"AI model settings and key\" below.",
  };

  /** Boot the runtime and say how it went. Returns the engine, or null. */
  static async start() {
    const status = document.querySelector("#assistant-status");
    const siteBase = new URL("./", import.meta.url).href;
    try {
      // Load the runtime here, so a missing or broken runtime is reported too.
      const { boot } = await import("./runtime/index.js");
      const booted = await boot("#agent-app", {
        originUrl: siteBase,
        sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", siteBase).href,
      });
      const { engine, trace } = booted;
      AssistantMount.engine = engine;
      AssistantMount.defaultReview = engine.onActionConfirm;
      engine.onActionConfirm = AssistantMount.review;
      AssistantMount.defaultConsent = engine.onConsent;
      engine.onConsent = AssistantMount.consent;
      AssistantMount.refuseTwins(engine);
      trace.addEventListener("event", ({ detail }) => AssistantMount.notice(detail));
      const input = document.querySelector("#ns-input");
      input?.setAttribute("aria-label", "Message to the assistant");
      if (input) input.placeholder = "Ask about a night, a planet or a handover";
      document.querySelector("#ns-newchat")?.addEventListener("click", () => document.querySelector("#assistant-notices").replaceChildren());
      const needsKey = AssistantMount.needsKey(engine);
      // The runtime opens its settings when there is no key. Here they stay a closed drawer,
      // because the planner needs none.
      const drawer = document.querySelector(".settings-drawer");
      if (drawer) drawer.open = false;
      status.textContent = needsKey ? AssistantMount.NO_KEY : engine.modelOverride === AssistantMount.SPARE.model ? AssistantMount.SPARE.inUse : engine.publisherFundedLLM ? AssistantMount.FREE : "The assistant is connected to this page and uses your own key.";
      // A chat that cannot answer yet stays small.
      document.querySelector("#agent-app").classList.toggle("needs-key", needsKey);
      AssistantMount.greet(needsKey);
      return engine;
    } catch (error) {
      // The page must keep working without the assistant.
      status.textContent = "The assistant could not load. The planner above still works.";
      const drawer = document.querySelector(".settings-drawer");
      if (drawer) drawer.hidden = true;
      console.error("Assistant startup failed", error);
      return null;
    }
  }

  /**
   * Refuse a partner network that defines two agents with one name, as the specification asks.
   * The runtime's own check does not look for this, and would run the last of the two.
   */
  static refuseTwins(engine) {
    const compile = engine._compile.bind(engine);
    engine._compile = async (...args) => {
      const compiled = await compile(...args);
      const names = compiled.network.config.tools.map((tool) => tool.name);
      if (new Set(names).size !== names.length) throw new Error(`Two agents in ${compiled.network.name} have the same name, so it was not used.`);
      return compiled;
    };
  }

  /** The same test as the runtime's "API key required" badge. */
  static needsKey(engine) {
    return !engine.mockLLM && !engine.publisherFundedLLM && (!engine.byokKey || engine.byokKey === "demo");
  }

  /** Replace the runtime's general first message. "New chat" keeps it for the visit. */
  static greet(needsKey) {
    const first = document.querySelector("#ns-msgs .ns-msg.bot");
    if (first) first.textContent = needsKey ? `${AssistantMount.GREETING}\n\nThis chat needs an AI provider key first. The planner above does not.` : AssistantMount.GREETING;
  }

  /* ---------- problems the visitor should see on the page, not only in the chat ---------- */

  /** The dome's name for a host the runtime reports, such as "localhost:8402". */
  static label(host, otherwise = host) {
    const link = [...document.querySelectorAll("#partner-links a")].find((a) => new URL(a.href).host === host);
    return link?.textContent || otherwise || "A partner site";
  }

  /** What one trace event means for the visitor, or null when it is routine. */
  static problemIn(event) {
    const said = `${event.error || ""} ${event.reason || ""} ${event.resultPreview || ""} ${event.preview || ""}`;
    if (event.kind === "composition_limit") return `A limit stopped part of this answer: ${event.reason}.`;
    if (/composition (cycle|depth)/i.test(said)) return `A partner call was stopped: ${event.error || event.reason}.`;
    if (event.kind === "consent" && event.decision === "declined") return `Nothing was sent to ${AssistantMount.label(event.peerOrigin)}.`;
    if (/did not finish within the 90 seconds/i.test(said)) return "The assistant ran out of time. If a dome's window was open, look at that dome's own page: the time may be held there.";
    if (event.phase !== "end" && event.kind !== "tool_result") return null;
    // Some providers report a problem inside a normal reply, which the runtime reads as an empty answer.
    if (event.kind === "run" && event.status !== "error" && event.answerPreview === "" && !AssistantMount.answeredWithForm()) return "The AI provider sent no answer. Send your message again.";
    if (/action not started/i.test(said)) return /hold|window/i.test(`${event.tool || ""} ${event.name || ""} ${said}`) ? "The dome's window was not opened. Nothing was held." : "You declined, so nothing was changed.";
    if (/outcome unknown|"status":\s*"unknown"/i.test(said)) {
      return /hold/i.test(`${event.tool || ""} ${event.name || ""} ${said}`)
        ? "The hold window closed before it finished. The outcome is unknown. Check the dome's own page before you try again."
        : "One action did not report back. The outcome is unknown. Check the page before you try again.";
    }
    if (event.status === "error" && (event.kind === "remote_fetch" || event.kind === "remote_call")) {
      return `${AssistantMount.label(event.peerOrigin)} could not be reached: ${event.error}. Answers from the other domes still count.`;
    }
    return null;
  }

  /** True when the last answer is a form to fill in, which comes without any text. */
  static answeredWithForm() {
    return Boolean(AssistantMount.engine?.trace.events.findLast((event) => event.kind === "agent_result")?.presentation);
  }

  /** What to do when OpenRouter turned a message away, or null. `offer` is true when the spare model could help. */
  static busyAdvice(event, model = "") {
    // A dome's agent uses the same model, so its call can be turned away too.
    if (event.status !== "error" || (event.kind !== "run" && event.kind !== "remote_call")) return null;
    const said = event.error || "", spare = model === AssistantMount.SPARE.model;
    if (spare && /openrouter\.ai refused the request \(HTTP 404\)/i.test(said)) {
      return { text: "OpenRouter would not send this to NVIDIA's free model. The privacy settings of your OpenRouter account may not allow it. You can choose another model in \"AI model settings and key\" below.", offer: false };
    }
    if (!/openrouter\.ai (has reached its limit|is busy)/i.test(said)) return null;
    // These limits count the visitor's requests to every free model, so another one would not help.
    if (/per[- ]day|daily/i.test(said)) return { text: "Your free OpenRouter requests for today are used up. They start again at 00:00 UTC. The planner above still works.", offer: false };
    if (/per[- ]min/i.test(said)) return { text: "You have reached OpenRouter's limit on free requests per minute. Wait a minute, then send your message again.", offer: false };
    if (spare) return { text: "This free model is busy too. Wait a minute, then send your message again. The planner above still works.", offer: false };
    return model.endsWith(":free") ? { text: AssistantMount.SPARE.offer, offer: true } : null;
  }

  /** Save the spare model with the visitor's own key, through the runtime's settings. The page then loads again. */
  static useSpare({ currentTarget: button }) {
    const field = document.querySelector("#ns-model");
    field.value = AssistantMount.SPARE.model;
    for (const type of ["input", "change"]) field.dispatchEvent(new Event(type, { bubbles: true }));
    document.querySelector("#ns-apply").click();
    // The runtime checks the model first, which can take a while or fail.
    Object.assign(button, { disabled: true, textContent: "Switching..." });
    setTimeout(() => Object.assign(button, { disabled: false, textContent: AssistantMount.SPARE.button }), 6000);
  }

  /* ---------- what the chat says it did ---------- */

  /** The actions that really succeeded for this message. A small model sometimes only says that it did one. */
  static done = new Set();
  static lastAnswer = "";

  /** Note what really happened, from the runtime's own events. */
  static remember(event) {
    if (event.kind === "run" && event.phase === "start") { AssistantMount.done.clear(); AssistantMount.lastAnswer = ""; }
    if (event.kind === "agent_result") AssistantMount.lastAnswer = event.text || "";
    const name = /^website_(use_plan|hold_time)$/.exec(event.kind === "tool_result" ? event.tool || "" : "")?.[1];
    if (name && /"status":\s*"succeeded"/.test(event.preview || "") && !/"ok":\s*false/.test(event.preview)) AssistantMount.done.add(name);
  }

  /** "use_plan" or "hold_time" when the answer claims it was done and it was not. Otherwise null. */
  static falseClaim(text, done) {
    // A no, an offer, a question or a condition is not a claim.
    const claims = String(text).split(/(?<=[.!?])\s+|\n+/).filter((s) => !/\?|\b(not|no|never|cannot|can|could|would|should|shall|if|once|want|unable|failed|declined|nothing)\b|n['’]t\b/i.test(s));
    const says = (pattern) => claims.some((s) => pattern.test(s));
    if (!done.has("use_plan") && says(/\b(put|placed|added|saved|set)\b.{0,90}\b(on|to|as) (the|your|this) (page|plan)\b|\b(plan|handover)\b.{0,60}\b(is|are|been) (now )?(saved|set|placed|put|on the page)\b/i)) return "use_plan";
    if (!done.has("hold_time") && says(/\b(have|has been|is now|['’]ve|successfully) (now |been |successfully )*(held|booked|reserved)\b/i)) return "hold_time";
    return null;
  }

  /** Correct the chat on the page when it claims something that did not happen. */
  static correct(list) {
    const claim = AssistantMount.falseClaim(AssistantMount.lastAnswer, AssistantMount.done);
    if (!claim) return;
    const item = document.createElement("li");
    const last = claim === "use_plan" ? api.lastHandover() : null;
    item.textContent = claim === "use_plan" ? "The chat is wrong here: no plan was put on the page." : "The chat is wrong here: no time was held.";
    if (last && api.checkPlan(last).ok) {
      const button = document.createElement("button");
      Object.assign(button, { type: "button", className: "btn btn-small", textContent: `Use the plan for ${last.planet}`, onclick: () => { if (api.usePlan(last).ok) item.textContent = "The plan is on the page now."; } });
      item.append(button);
    }
    list.append(item);
    setTimeout(() => item.scrollIntoView({ block: "center", behavior: "instant" }), 100);
  }

  static notice(event) {
    AssistantMount.remember(event);
    const list = document.querySelector("#assistant-notices");
    if (!list) return;
    // A new message starts with a clean list.
    if (event.kind === "run" && event.phase === "start") return list.replaceChildren();
    if (event.kind === "run" && event.phase === "end" && event.status !== "error") AssistantMount.correct(list);
    const busy = AssistantMount.busyAdvice(event, AssistantMount.engine?.modelOverride);
    const text = busy?.text || AssistantMount.problemIn(event);
    // The chat sits below this list, so an offer could be missed. While the agents still work, the chat
    // stays in view. At the end this waits for the chat's own message, which may scroll too.
    if (event.kind === "run" && event.phase === "end") setTimeout(() => list.querySelector("button")?.scrollIntoView({ block: "center", behavior: "instant" }), 100);
    const known = [...list.children].find((item) => item.dataset.text === text);
    if (!text || known) return;
    const item = document.createElement("li");
    item.dataset.text = item.textContent = text;
    if (busy?.offer) {
      const button = document.createElement("button");
      Object.assign(button, { type: "button", className: "btn btn-small", textContent: AssistantMount.SPARE.button, onclick: AssistantMount.useSpare });
      item.append(button);
    }
    list.append(item);
  }

  /* ---------- confirmation and consent ---------- */

  /** Ask before an action runs. This page's own get its dialog. A partner's get the runtime's. */
  static async review(items) {
    const pageOrigin = new URL(document.URL).origin;
    const isOurs = (item) => item.origin === pageOrigin && Object.hasOwn(AssistantMount.DIALOGS, item.action);
    // A form that bundles one of our actions with others would skip its dialog, so nothing runs.
    const bundled = items.length > 1 && items.find(isOurs);
    if (bundled) throw new Error(`Nothing ran. "${AssistantMount.DIALOGS[bundled.action].confirm}" needs its own confirmation, so ask the assistant to do that on its own.`);
    let confirmed;
    if (items.length === 1 && isOurs(items[0])) {
      const content = await AssistantMount.dialogContent(items[0]);
      // A dialog would offer a button that cannot work. The agent gets the reason instead.
      if (content.refusal) throw new Error(content.refusal);
      confirmed = await new Promise((resolve) => AssistantMount.openDialog(content, resolve));
    } else {
      confirmed = await AssistantMount.defaultReview(items);
    }
    AssistantMount.keepFocusInChat();
    return confirmed;
  }

  /** The runtime's consent card, named for screen readers and focused while it waits. */
  static async consent(info) {
    // Name the dome from this page's own list, not from what the partner calls itself.
    const answer = AssistantMount.defaultConsent({ ...info, peerLabel: AssistantMount.label(info.peerOrigin, info.peerLabel) });
    // The runtime's card stops at 140 characters. The visitor should see all of what will be sent.
    const question = [...document.querySelectorAll("#ns-msgs .ns-consent-req")].at(-1);
    if (question && info.requestText) question.textContent = `\u201c${info.requestText}\u201d`;
    AssistantMount.focusConsentCard();
    const decision = await answer;
    AssistantMount.keepFocusInChat();
    return decision;
  }

  static focusConsentCard() {
    const card = [...document.querySelectorAll("#ns-msgs .ns-consent")].at(-1);
    const title = card?.querySelector(".ns-consent-title");
    if (!title) return;
    card.setAttribute("role", "group");
    card.setAttribute("aria-label", title.textContent);
    // A visitor typing in one of the page's own forms keeps focus.
    const active = document.activeElement;
    if (active && active !== document.body && !active.closest("#agent-app")) return;
    // Enter cannot activate a title, so a stray Enter answers nothing.
    title.tabIndex = -1;
    title.focus();
  }

  static async dialogContent(item) {
    let details = {};
    try {
      details = (await AssistantMount.reviewDetails(item.action, item.arguments)) || {};
    } catch (error) {
      // The dialog then opens the exact call, and the visitor decides.
      console.error("Could not add details to the confirmation dialog", error);
    }
    return {
      ...AssistantMount.DIALOGS[item.action],
      details,
      refusal: details.refusal,
      exact: `${item.action} on ${item.origin} (${item.effect})\n${JSON.stringify(item.arguments, null, 2)}`,
    };
  }

  /** Readable details of the plan or the questions, or {refusal} when the planner would refuse it. */
  static async reviewDetails(action, args) {
    if (action === "second_opinion") {
      const { ok, checks, reason } = api.checksOf(args?.handoverId);
      return ok ? Object.fromEntries(checks.map((c, i) => [`${i + 1}. ${c.label}`, skyQuestion(c)])) : { refusal: reason };
    }
    if (action !== "use_plan") return {};
    const check = api.checkPlan(args);
    if (!check.ok) return { refusal: check.reason };
    const { transit, handover } = check;
    return {
      Planet: transit.planet,
      Night: spell(transit.window.start),
      Window: `${clock(transit.window.start)} to ${clock(transit.window.end)} UTC`,
      "Who observes": handover.legs.map((l) => `${l.observer === "home" ? "You" : api.observerLabel(l.observer)}, ${clock(l.start)} to ${clock(l.end)}`).join("; "),
      Covered: `${Math.round(handover.coveragePct)}%`,
    };
  }

  /** A question, a plain sentence, the details, the exact call, and two buttons. */
  static openDialog(content, resolve) {
    const add = (parent, tag, text) => {
      const node = document.createElement(tag);
      if (text !== undefined) node.textContent = text;
      parent.append(node);
      return node;
    };
    const dialog = document.createElement("dialog");
    dialog.className = "assistant-review";
    dialog.setAttribute("aria-labelledby", "assistant-review-title");
    const heading = add(dialog, "h2", content.title);
    heading.id = "assistant-review-title";
    // Start on the heading, which Enter cannot activate, so a stray Enter confirms nothing.
    heading.tabIndex = -1;
    heading.autofocus = true;
    add(dialog, "p", content.sentence);
    const entries = Object.entries(content.details);
    if (entries.length) {
      const list = add(dialog, "dl");
      for (const [label, value] of entries) {
        add(list, "dt", label);
        add(list, "dd", String(value));
      }
    }
    const exact = add(dialog, "details");
    exact.open = !entries.length;
    add(exact, "summary", "Technical details");
    add(exact, "pre", content.exact);
    add(dialog, "button", content.confirm).addEventListener("click", () => dialog.close("confirm"));
    const decline = add(dialog, "button", content.decline);
    decline.className = "assistant-decline";
    decline.addEventListener("click", () => dialog.close("decline"));
    // Escape also closes the dialog, without "confirm".
    dialog.addEventListener("close", () => {
      dialog.remove();
      resolve(dialog.returnValue === "confirm");
    });
    document.body.append(dialog);
    dialog.showModal();
  }

  /** Put focus back in the chat when a dialog or a consent card left it on the page body. */
  static keepFocusInChat() {
    if (document.activeElement === document.body || document.activeElement === null) {
      document.querySelector("#ns-input")?.focus();
    }
  }
}

// Boot only in a browser. Node tests import this file to check the dialog's words.
if (typeof window !== "undefined") await AssistantMount.start();
