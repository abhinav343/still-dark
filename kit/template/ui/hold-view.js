// The form in the dome's own window, opened when another site asks to hold time.
// What the visitor types here stays in this browser.
const MIN = 60000;
const CONTACT_KEY = "dome-contact-name";

function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) node.setAttribute(key, value);
  node.append(...children.filter(Boolean));
  return node;
}

const format = (options) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", hourCycle: "h23", ...options });
const clock = format({ hour: "2-digit", minute: "2-digit" });
const day = format({ weekday: "long", day: "numeric", month: "long", year: "numeric" });

const remembered = () => {
  try { return localStorage.getItem(CONTACT_KEY) || ""; } catch { return ""; }
};
const remember = (name) => {
  try { if (name) localStorage.setItem(CONTACT_KEY, name); else localStorage.removeItem(CONTACT_KEY); } catch { /* private browsing */ }
};

/**
 * Show the request and wait for the visitor.
 * `request` is { raDeg, decDeg, start, end }, times in UTC. Resolves with { confirmed, contact }.
 */
export async function showHoldForm({ dome, request }) {
  const [start, end] = [Date.parse(request.start), Date.parse(request.end)];
  // The Sun's time at the dome, to the nearest half hour. It is close to the clock there.
  const shift = Math.round((dome.lonDeg / 15) * 2) * 30 * MIN;
  const span = (from, to) => `${clock.format(from)} to ${clock.format(to)}`;

  document.title = `Hold time at ${dome.label}`;
  document.documentElement.lang = "en";
  const sheet = h("link", { rel: "stylesheet", href: new URL("./styles.css", import.meta.url).href });
  const icon = h("link", { rel: "icon", href: new URL("./favicon.svg", import.meta.url).href, type: "image/svg+xml" });
  const width = h("meta", { name: "viewport", content: "width=device-width, initial-scale=1" });
  // Show the form once its styles are in, or after 1.5 s without them.
  const styled = new Promise((resolve) => {
    sheet.onload = sheet.onerror = resolve;
    setTimeout(resolve, 1500);
  });
  document.head.append(width, icon, sheet);
  document.body.classList.add("hold-window");

  const heading = h("h1", { tabindex: "-1" }, "Hold this time?");
  const contact = h("input", { id: "hold-contact", type: "text", maxlength: "80", autocomplete: "name" });
  contact.value = remembered();
  const yes = h("button", { type: "submit", class: "btn btn-yellow" }, "Hold this time");
  const no = h("button", { type: "button", class: "btn btn-line" }, "Don't hold");
  const form = h("form", {},
    h("label", { class: "field", for: "hold-contact" }, "Contact name, optional", contact),
    h("p", { class: "small" }, "The name stays in this browser. The site that asked gets only a reference and the times."),
    h("div", { class: "btns" }, yes, no));
  const box = h("main", { class: "hold" },
    h("p", { class: "hold-site" }, dome.label),
    heading,
    h("p", { class: "notice" }, dome.demo ? "This is a demo. No real telescope is booked." : "This site keeps the hold in your browser only. Contact the observatory to book the telescope."),
    h("p", { class: "hold-time" }, `${span(start, end)} UTC`),
    h("p", {}, `${day.format(start)}. About ${span(start + shift, end + shift)} by the Sun at the dome.`),
    h("p", {}, `Star at RA ${request.raDeg}°, Dec ${request.decDeg}°.`),
    form,
    h("p", { class: "small" }, "If you came from a chat, it stops listening after about a minute. A time you hold here stays held, and this dome's page lists it."));
  await styled;
  document.body.append(box);
  heading.focus();

  return new Promise((resolve) => {
    const finish = (confirmed) => {
      const name = contact.value.trim();
      if (confirmed) remember(name);
      box.replaceChildren(h("p", { class: "hold-site" }, dome.label), h("h1", { role: "status" }, confirmed ? "Confirmed." : "Not held."), h("p", {}, confirmed ? "The reference goes back to the site that asked. You can close this window." : "Nothing was booked. You can close this window."));
      resolve({ confirmed, contact: confirmed ? name : "" });
    };
    form.addEventListener("submit", (event) => { event.preventDefault(); finish(true); });
    no.addEventListener("click", () => finish(false));
  });
}
