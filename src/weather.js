// Cloud cover from Open-Meteo (open-meteo.com, CC BY 4.0). Free, with no key, about 16 days ahead.

const API = "https://api.open-meteo.com/v1/forecast";
export const WEATHER_SOURCE = "Open-Meteo hourly cloud cover";
export const FORECAST_DAYS = 16;
const PAST_DAYS = 90;
const TIMEOUT_MS = 8000;
const HOUR_MS = 3600000;
const DAY_MS = 86400000;

const unknown = (reason) => ({ pct: null, source: null, reason });
const day = (ms) => new Date(ms).toISOString().slice(0, 10);

/**
 * Mean cloud cover over a stretch of time, in percent. Never throws: when there is no
 * number, `pct` is null and `reason` says why. The place is rounded to 0.1 degree, about
 * 11 km, so the weather service never gets an exact position.
 */
export async function cloudCover({ latDeg, lonDeg, startMs, endMs, fetchImpl = globalThis.fetch }) {
  try {
    if (![latDeg, lonDeg, startMs, endMs].every(Number.isFinite) || endMs < startMs) return unknown("Cloud unknown: the place or time is not valid.");
    const today = Math.floor(Date.now() / DAY_MS) * DAY_MS;
    if (endMs >= today + FORECAST_DAYS * DAY_MS) return unknown(`Cloud unknown: the forecast reaches ${FORECAST_DAYS} days ahead.`);
    if (startMs < today - PAST_DAYS * DAY_MS) return unknown("Cloud unknown: that date is too long ago.");
    const query = new URLSearchParams({
      latitude: latDeg.toFixed(1), longitude: lonDeg.toFixed(1), hourly: "cloud_cover",
      timeformat: "unixtime", timezone: "GMT", start_date: day(startMs), end_date: day(endMs),
    });
    const response = await fetchImpl(`${API}?${query}`, { signal: AbortSignal.timeout(TIMEOUT_MS), credentials: "omit", referrerPolicy: "no-referrer" });
    if (!response.ok) return unknown("Cloud unknown: the weather service did not answer.");
    const { hourly } = await response.json();
    const from = Math.floor(startMs / HOUR_MS) * HOUR_MS;
    const values = hourly.cloud_cover.filter((value, i) => {
      const at = hourly.time[i] * 1000;
      return at >= from && at <= endMs && Number.isFinite(value) && value >= 0 && value <= 100;
    });
    if (!values.length) return unknown("Cloud unknown: there is no forecast for that time.");
    return { pct: Math.round(values.reduce((sum, v) => sum + v, 0) / values.length), source: WEATHER_SOURCE, reason: null };
  } catch {
    return unknown("Cloud unknown: the weather service could not be reached.");
  }
}
