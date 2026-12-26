// Time scales and the one text form for times: UTC to the minute, such as 2027-01-14T21:35Z.

export const DAY_MS = 86400000;
export const MINUTE_MS = 60000;
const UNIX_EPOCH_JD = 2440587.5;
const TT_MINUS_TAI = 32.184;

// Seconds by which atomic time (TAI) leads UTC, from each date on. No leap second has been
// added since 2017, so TDB-UTC is 69.184 s for every date the planner looks at.
const LEAP_SECONDS = [
  ["1980-01-01", 19], ["1981-07-01", 20], ["1982-07-01", 21], ["1983-07-01", 22], ["1985-07-01", 23],
  ["1988-01-01", 24], ["1990-01-01", 25], ["1991-01-01", 26], ["1992-07-01", 27], ["1993-07-01", 28],
  ["1994-07-01", 29], ["1996-01-01", 30], ["1997-07-01", 31], ["1999-01-01", 32], ["2006-01-01", 33],
  ["2009-01-01", 34], ["2012-07-01", 35], ["2015-07-01", 36], ["2017-01-01", 37],
].map(([date, seconds]) => [Date.parse(date), seconds]);

export const msToJd = (ms) => ms / DAY_MS + UNIX_EPOCH_JD;
export const jdToMs = (jd) => (jd - UNIX_EPOCH_JD) * DAY_MS;

/** TDB minus UTC in seconds. TDB and TT differ by under 2 ms, which is ignored. */
export function tdbMinusUtc(ms) {
  let leap = LEAP_SECONDS[0][1];
  for (const [from, seconds] of LEAP_SECONDS) if (ms >= from) leap = seconds;
  return leap + TT_MINUS_TAI;
}

/** Julian centuries of dynamical time since J2000. */
export const centuries = (ms) => (msToJd(ms) + tdbMinusUtc(ms) / 86400 - 2451545) / 36525;

/** Write a time as UTC to the nearest minute: 2027-01-14T21:35Z. */
export const toIsoMinute = (ms) => `${new Date(Math.round(ms / MINUTE_MS) * MINUTE_MS).toISOString().slice(0, 16)}Z`;

/** Read a UTC time. Takes 2027-01-14T21:35Z, with seconds, or "2027-01-14 21:35 UTC". NaN when it is not one. */
export function parseUtc(text) {
  const match = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(:\d{2}(?:\.\d{1,3})?)?\s?(?:Z|UTC)?$/.exec(String(text ?? "").trim());
  return match ? parseParts(match[1], match[2], match[3]) : NaN;
}

function parseParts(date, clock, seconds = ":00") {
  const ms = Date.parse(`${date}T${clock}${seconds}Z`);
  // Date.parse rolls 30 February over to March, so check that the day survived.
  return Number.isFinite(ms) && new Date(ms).toISOString().startsWith(date) ? ms : NaN;
}

/** Read a calendar date, 2027-01-14, as its midnight UTC. NaN when it is not a real date. */
export const parseDate = (text) => (/^\d{4}-\d{2}-\d{2}$/.test(String(text)) ? parseParts(String(text), "00:00") : NaN);

/** Noon by the Sun on a calendar date at a longitude: the moment one observing night begins to count. */
export const solarNoon = (dateMs, lonDeg) => dateMs + (12 - lonDeg / 15) * 3600000;
