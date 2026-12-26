// Take a dated snapshot of transiting planets from the NASA Exoplanet Archive.
// Usage: node scripts/fetch-planets.mjs        writes src/data/planets.json
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { hjdToBjd, jdToMs, tdbMinusUtc } from "../src/sky/index.js";

const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src/data/planets.json");
const TAP = "https://exoplanetarchive.ipac.caltech.edu/TAP/sync";
const COLUMNS = [
  "pl_name", "hostname", "ra", "dec", "sy_vmag", "pl_orbper", "pl_orbpererr1", "pl_orbpererr2", "pl_tranmid",
  "pl_tranmiderr1", "pl_tranmiderr2", "pl_trandur", "pl_trandep", "pl_tsystemref", "pl_refname",
  "pl_orbperlim", "pl_tranmidlim", "pl_trandurlim", "pl_trandeplim",
];
// One default row for each planet, so every number comes from one paper.
const QUERY = `select ${COLUMNS.join(",")} from ps where default_flag=1 and tran_flag=1 and sy_vmag<13.5 and pl_trandep>=0.4`;

const utcToTdb = (jd) => jd + tdbMinusUtc(jdToMs(jd)) / 86400;

// How each time label becomes BJD (TDB). The note says what had to be assumed.
const TIME_SYSTEMS = {
  "BJD-TDB": { convert: (t) => t, note: null },
  BJD: { convert: (t) => t, note: "The paper gives BJD without a time scale. BJD-TDB is assumed; if it was UTC, times are about a minute off." },
  "BJD-UTC": { convert: utcToTdb, note: null },
  "HJD-TDB": { convert: hjdToBjd, note: null },
  "HJD-UTC": { convert: (t, ra, dec) => hjdToBjd(utcToTdb(t), ra, dec), note: null },
  HJD: { convert: (t, ra, dec) => hjdToBjd(utcToTdb(t), ra, dec), note: "The paper gives HJD without a time scale. HJD-UTC is assumed; if it was TDB, times are about a minute off." },
};

const slugOf = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const round = (value, digits) => Number(value.toFixed(digits));

// The accents the archive writes as HTML entities, such as &eacute; and &Scaron;.
const MARKS = { acute: "\u0301", grave: "\u0300", caron: "\u030C", uml: "\u0308", circ: "\u0302", tilde: "\u0303", cedil: "\u0327", ring: "\u030A" };

function decodeEntities(text) {
  const plain = text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&([A-Za-z])(acute|grave|caron|uml|circ|tilde|cedil|ring);/g, (_, letter, mark) => `${letter}${MARKS[mark]}`.normalize("NFC"))
    .replace(/&oslash;/g, "\u00F8").replace(/&Oslash;/g, "\u00D8").replace(/&amp;/g, "&");
  if (/&#?\w+;/.test(plain)) throw new Error(`Unknown HTML entity in "${plain}"`);
  return plain;
}

/** Take the label and link out of the archive's anchor text. */
function referenceOf(anchor) {
  const label = decodeEntities(String(anchor).replace(/<[^>]*>/g, "")).replace(/\s+/g, " ").trim();
  const url = /href=["']?(https:\/\/[^\s"'>]+)/.exec(anchor)?.[1].replace(/&amp;/g, "&") ?? null;
  return { label, url };
}

/** The larger of two published error bars, or null when there is none. */
function errorOf(up, down) {
  const sizes = [up, down].filter((v) => Number.isFinite(v)).map(Math.abs);
  return sizes.length ? Math.max(...sizes) : null;
}

/** Turn one archive row into a planet, or give the reason it is left out. */
export function planetFrom(row) {
  const needed = [row.ra, row.dec, row.sy_vmag, row.pl_orbper, row.pl_tranmid, row.pl_trandur, row.pl_trandep];
  if (!needed.every(Number.isFinite)) return { skip: "no period, mid-time or duration" };
  if (row.pl_orbperlim || row.pl_tranmidlim || row.pl_trandurlim || row.pl_trandeplim) return { skip: "a value is only a limit" };
  if (!(row.pl_orbper > 0) || !(row.pl_trandur > 0) || row.pl_trandur / 24 > row.pl_orbper / 2) return { skip: "impossible period or duration" };
  const system = TIME_SYSTEMS[row.pl_tsystemref];
  if (!system) return { skip: row.pl_tsystemref ? `time given only as ${row.pl_tsystemref}` : "no time system given" };
  const { label, url } = referenceOf(row.pl_refname);
  return {
    planet: {
      slug: slugOf(row.pl_name), name: row.pl_name, star: row.hostname,
      raDeg: round(row.ra, 5), decDeg: round(row.dec, 5), vmag: round(row.sy_vmag, 2),
      depthPct: round(row.pl_trandep, 3), durationH: round(row.pl_trandur, 4),
      periodD: row.pl_orbper, periodErrD: errorOf(row.pl_orbpererr1, row.pl_orbpererr2),
      midBjdTdb: round(system.convert(row.pl_tranmid, row.ra, row.dec), 6), midErrD: errorOf(row.pl_tranmiderr1, row.pl_tranmiderr2),
      timeSystem: row.pl_tsystemref, timeNote: system.note,
      reference: { label, url },
    },
  };
}

async function main() {
  const response = await fetch(`${TAP}?${new URLSearchParams({ query: QUERY, format: "json" })}`, { signal: AbortSignal.timeout(50000) });
  const text = await response.text();
  if (!response.ok || !text.trimStart().startsWith("[")) throw new Error(`The archive answered ${response.status}: ${text.slice(0, 300)}`);
  const rows = JSON.parse(text);
  const planets = [];
  const skipped = {};
  for (const row of rows) {
    const { planet, skip } = planetFrom(row);
    if (planet) planets.push(planet); else skipped[skip] = (skipped[skip] ?? 0) + 1;
  }
  planets.sort((a, b) => a.slug.localeCompare(b.slug, "en"));
  if (new Set(planets.map((p) => p.slug)).size !== planets.length) throw new Error("Two planets share a slug.");
  if (planets.length < 100) throw new Error(`Only ${planets.length} planets came back, so the old file was kept.`);
  const head = {
    source: "NASA Exoplanet Archive, Planetary Systems table (ps), default parameter sets",
    sourceUrl: "https://exoplanetarchive.ipac.caltech.edu/",
    doi: "10.26133/NEA12",
    retrieved: new Date().toISOString().slice(0, 10),
    selection: "Transiting, V under 13.5, depth at least 0.4%, with period, mid-time and duration from one paper. Mid-times are converted to BJD-TDB.",
    acknowledgement: "This research has made use of the NASA Exoplanet Archive, which is operated by the California Institute of Technology, under contract with the National Aeronautics and Space Administration under the Exoplanet Exploration Program.",
  };
  // One planet a line keeps the file small and its changes readable.
  const body = planets.map((planet) => `    ${JSON.stringify(planet)}`).join(",\n");
  await writeFile(OUT, `${JSON.stringify(head, null, 2).slice(0, -2)},\n  "planets": [\n${body}\n  ]\n}\n`);
  console.log(`${rows.length} rows, ${planets.length} planets kept.`);
  for (const [reason, count] of Object.entries(skipped)) console.log(`  left out ${count}: ${reason}`);
  const counts = {};
  for (const { timeSystem } of planets) counts[timeSystem] = (counts[timeSystem] ?? 0) + 1;
  console.log(`  time systems: ${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(", ")}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
