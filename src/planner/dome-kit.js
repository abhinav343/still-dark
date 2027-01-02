// The Dome Kit in the browser: turns an observatory's settings into the files of its own site.
// The build leaves a template at kit/template.json. It holds the text of each file that depends
// on the settings, and names the files a dome shares with this planner, which are read from here.
import { NAME_STANDIN, configProblems, fillText, fullSettings, settingsText, tokensOf } from "./dome-settings.js";

async function fetchBytes(file) {
  const response = await fetch(new URL(`../${file}`, import.meta.url));
  if (!response.ok) throw new Error(`Could not load ${file} (${response.status}).`);
  return new Uint8Array(await response.arrayBuffer());
}

/** The files of a dome's site, as { path, bytes }, the same ones that kit/make-dome.mjs writes. */
export async function domeFiles(config, read = fetchBytes) {
  const problems = configProblems(config);
  if (problems.length) throw new Error(problems.join("\n"));
  const dome = fullSettings(config);
  const values = tokensOf(dome);
  const template = JSON.parse(new TextDecoder().decode(await read("kit/template.json")));
  const named = (text) => text.replaceAll(NAME_STANDIN, dome.network);
  const encode = (text) => new TextEncoder().encode(text);
  const own = Object.entries(template.texts).map(([file, text]) => ({ path: named(file), bytes: encode(fillText(file, named(text), values)) }));
  const shared = await Promise.all(template.shared.map(async (file) => ({ path: file, bytes: await read(file) })));
  return [...own, ...shared, { path: "dome.json", bytes: encode(settingsText(dome)) }].sort((a, b) => (a.path < b.path ? -1 : 1));
}
