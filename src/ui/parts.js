// Small pieces the planner page's scripts share: building elements, times in words, and refusals.
export const MIN = 60000;

/** Build an element. Text always goes in as text, never as HTML. */
export function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "on") for (const [type, run] of Object.entries(value)) node.addEventListener(type, run);
    else if (key === "class") node.className = value;
    else if (key === "style") for (const [name, v] of Object.entries(value)) node.style.setProperty(name, v);
    else node.setAttribute(key, value === true ? "" : value);
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

export const ms = (iso) => Date.parse(iso);
export const UTC = { timeZone: "UTC" };
export const formatter = (options) => new Intl.DateTimeFormat("en-GB", { hourCycle: "h23", ...options });
const clockUtc = formatter({ ...UTC, hour: "2-digit", minute: "2-digit" });
const dayUtc = formatter({ ...UTC, weekday: "short", day: "numeric", month: "short" });
export const longDayUtc = formatter({ ...UTC, weekday: "long", day: "numeric", month: "long", year: "numeric" });
export const time = (t) => clockUtc.format(t);
export const day = (t) => dayUtc.format(t).replace(",", "");
export const range = (from, to) => `${time(from)} to ${time(to)}`;
export const minutes = (from, to) => Math.round((to - from) / MIN);

export function duration(total) {
  const hours = Math.floor(total / 60);
  const rest = Math.round(total % 60);
  return [hours ? `${hours} h` : "", rest || !hours ? `${rest} min` : ""].filter(Boolean).join(" ");
}

export const sentence = (text) => {
  const clean = String(text ?? "").trim();
  if (!clean) return "";
  return clean[0].toUpperCase() + clean.slice(1) + (/[.?]$/.test(clean) ? "" : ".");
};
export const listText = (items) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

export function show(node, text) {
  node.textContent = text || "";
  node.hidden = !text;
}

/** Mark a field as the one a refusal is about. Its own hint is kept and comes back later. */
export function markField(field, box) {
  const hint = field.getAttribute("aria-describedby") || "";
  field.dataset.hint = hint;
  field.setAttribute("aria-invalid", "true");
  field.setAttribute("aria-describedby", `${box.id} ${hint}`.trim());
}

/** Show a refusal next to its form and move to the field it is about. */
export function refuse(form, box, result) {
  show(box, sentence(result.reason || "That did not work"));
  const field = result.field && form.elements.namedItem(result.field);
  if (!field?.setAttribute) return;
  markField(field, box);
  field.focus();
}

export function clearRefusal(form, box) {
  show(box, "");
  for (const field of form.querySelectorAll("[aria-invalid]")) {
    field.removeAttribute("aria-invalid");
    if (field.dataset.hint) field.setAttribute("aria-describedby", field.dataset.hint); else field.removeAttribute("aria-describedby");
  }
}

/** A pause for long sums: it gives the page a moment now and then, so that it stays quick. */
export function breather() {
  let rested = performance.now();
  return async () => {
    if (performance.now() - rested < 12) return;
    await new Promise((done) => setTimeout(done));
    rested = performance.now();
  };
}

/** Hand the visitor a file that was made in the page. */
export function download(name, parts, type) {
  const url = URL.createObjectURL(new Blob(parts, { type }));
  const link = h("a", { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
