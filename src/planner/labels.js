// Times in words for people, next to the UTC times that programs use.
import { parseUtc } from "../sky/index.js";

const format = (ms, options, timeZone) => new Intl.DateTimeFormat("en-GB", { hourCycle: "h23", ...options, timeZone }).format(ms).replace(",", "");

/** One stretch of time on the clock of a time zone, such as "Fri 15 Jan 03:05 to 06:20 local time". The zone is not named. */
export function localSpan({ start, end }, timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone) {
  const [from, to] = [parseUtc(start), parseUtc(end)];
  const first = format(from, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }, timeZone);
  return `${first} to ${format(to, { hour: "2-digit", minute: "2-digit" }, timeZone)} local time`;
}

/**
 * The date whose evening is tonight at a longitude, by the Sun's time there. Until six in the
 * morning the night that is still going on counts, as search names a night by its evening.
 */
export const tonight = (lonDeg, now = Date.now()) => new Date(now + (lonDeg / 15 - 6) * 3600000).toISOString().slice(0, 10);

/** Tonight and the next nights with their weekdays, so that nobody has to count days. */
export function nextDates(count, lonDeg, now = Date.now()) {
  const first = Date.parse(tonight(lonDeg, now));
  return Array.from({ length: count }, (_, i) => {
    const day = new Date(first + i * 86400000);
    return `${day.toISOString().slice(0, 10)} ${format(day, { weekday: "short" }, "UTC")}`;
  });
}
