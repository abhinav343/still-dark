// Low-precision positions of the Sun, Moon and Earth, and precession.
// Formulas: Jean Meeus, Astronomical Algorithms, 2nd edition, chapters 12, 21, 22, 25, 47.
// Good to about 0.01 degree for the Sun and 0.1 degree for the Moon.
import { centuries, msToJd } from "./time.js";

export const RAD = Math.PI / 180;
export const wrap360 = (deg) => ((deg % 360) + 360) % 360;
export const wrap180 = (deg) => wrap360(deg + 180) - 180;
const sinD = (deg) => Math.sin(deg * RAD);
const cosD = (deg) => Math.cos(deg * RAD);

export const obliquity = (t) => 23.4392911 - 0.0130042 * t;

/** Greenwich mean sidereal time in degrees. UT1 is taken as UTC, which is under 1 s off. */
export function siderealDeg(ms) {
  const d = msToJd(ms) - 2451545;
  const t = d / 36525;
  return wrap360(280.46061837 + 360.98564736629 * d + 0.000387933 * t * t);
}

const toEquatorial = (lonDeg, latDeg, t) => {
  const e = obliquity(t);
  const x = cosD(latDeg) * cosD(lonDeg);
  const y = cosD(e) * cosD(latDeg) * sinD(lonDeg) - sinD(e) * sinD(latDeg);
  const z = sinD(e) * cosD(latDeg) * sinD(lonDeg) + cosD(e) * sinD(latDeg);
  return [x, y, z];
};
const toAngles = ([x, y, z]) => ({ raDeg: wrap360(Math.atan2(y, x) / RAD), decDeg: Math.atan2(z, Math.hypot(x, y)) / RAD });

export const unitVector = ({ raDeg, decDeg }) => [cosD(decDeg) * cosD(raDeg), cosD(decDeg) * sinD(raDeg), sinD(decDeg)];

/** The Sun's geometric longitude (mean equinox of date) and distance in astronomical units. */
function sunOrbit(t) {
  const anomaly = 357.52911 + 35999.05029 * t;
  const centre = (1.914602 - 0.004817 * t) * sinD(anomaly) + 0.019993 * sinD(2 * anomaly) + 0.000289 * sinD(3 * anomaly);
  const e = 0.016708634 - 0.000042037 * t;
  return {
    lonDeg: 280.46646 + 36000.76983 * t + centre,
    au: (1.000001018 * (1 - e * e)) / (1 + e * cosD(anomaly + centre)),
  };
}

/** The Sun's apparent right ascension and declination, equinox of date. */
export function sunPosition(ms) {
  const t = centuries(ms);
  // Aberration and the largest nutation term.
  const lon = sunOrbit(t).lonDeg - 0.00569 - 0.00478 * sinD(125.04 - 1934.136 * t);
  return toAngles(toEquatorial(lon, 0, t));
}

// The giant planets pull the Sun off the centre of mass: mass over the Sun's, mean longitude
// at J2000, degrees a century, semi-major axis, eccentricity, longitude of perihelion,
// inclination, ascending node.
const GIANTS = [
  [1 / 1047.35, 34.35, 3034.9057, 5.2026, 0.0485, 14.33, 1.303, 100.46],
  [1 / 3497.9, 50.08, 1222.1138, 9.5549, 0.0555, 93.06, 2.489, 113.67],
  [1 / 22903, 314.05, 428.4669, 19.2184, 0.0463, 173.0, 0.773, 74.01],
  [1 / 19412, 304.35, 218.4862, 30.1104, 0.009, 48.12, 1.77, 131.78],
];

/** The Sun from the solar system's centre of mass, in astronomical units, equator of date. */
export function sunFromBarycentre(ms) {
  const t = centuries(ms);
  const total = [0, 0, 0];
  for (const [mass, lon0, rate, axis, e, perihelion, incl, node] of GIANTS) {
    const anomaly = lon0 + rate * t - perihelion;
    const centre = (2 * e * sinD(anomaly) + 1.25 * e * e * sinD(2 * anomaly)) / RAD;
    const r = (axis * (1 - e * e)) / (1 + e * cosD(anomaly + centre));
    const lon = lon0 + rate * t + centre + 1.397 * t;
    const v = toEquatorial(lon, incl * sinD(lon - node), t);
    for (let i = 0; i < 3; i += 1) total[i] -= mass * r * v[i];
  }
  return total;
}

/** The Earth from the solar system's centre of mass, in astronomical units, equator of date. */
export function earthFromBarycentre(ms) {
  const t = centuries(ms);
  const { lonDeg, au } = sunOrbit(t);
  const sun = toEquatorial(lonDeg, 0, t);
  return sunFromBarycentre(ms).map((offset, i) => offset - au * sun[i]);
}

/** Move a J2000 position to the equinox of date. */
export function precess(raDeg, decDeg, ms) {
  const t = centuries(ms);
  const zeta = (2306.2181 * t + 0.30188 * t * t + 0.017998 * t ** 3) / 3600;
  const z = (2306.2181 * t + 1.09468 * t * t + 0.018203 * t ** 3) / 3600;
  const theta = (2004.3109 * t - 0.42665 * t * t - 0.041833 * t ** 3) / 3600;
  const a = cosD(decDeg) * sinD(raDeg + zeta);
  const b = cosD(theta) * cosD(decDeg) * cosD(raDeg + zeta) - sinD(theta) * sinD(decDeg);
  const c = sinD(theta) * cosD(decDeg) * cosD(raDeg + zeta) + cosD(theta) * sinD(decDeg);
  return { raDeg: wrap360(Math.atan2(a, b) / RAD + z), decDeg: Math.atan2(c, Math.hypot(a, b)) / RAD };
}

// Largest periodic terms of the Moon's longitude and latitude: [D, M, M', F, degrees].
const MOON_LON = [
  [0, 0, 1, 0, 6.288774], [2, 0, -1, 0, 1.274027], [2, 0, 0, 0, 0.658314], [0, 0, 2, 0, 0.213618],
  [0, 1, 0, 0, -0.185116], [0, 0, 0, 2, -0.114332], [2, 0, -2, 0, 0.058793], [2, -1, -1, 0, 0.057066],
  [2, 0, 1, 0, 0.053322], [2, -1, 0, 0, 0.045758], [0, 1, -1, 0, -0.040923], [1, 0, 0, 0, -0.03472],
  [0, 1, 1, 0, -0.030383], [2, 0, 0, -2, 0.015327], [0, 0, 1, 2, -0.012528], [0, 0, 1, -2, 0.01098],
];
const MOON_LAT = [
  [0, 0, 0, 1, 5.128122], [0, 0, 1, 1, 0.280602], [0, 0, 1, -1, 0.277693], [2, 0, 0, -1, 0.173237],
  [2, 0, -1, 1, 0.055413], [2, 0, -1, -1, 0.046271], [2, 0, 0, 1, 0.032573], [0, 0, 2, 1, 0.017198],
];

/** The Moon from the Earth's centre, equinox of date. */
export function moonPosition(ms) {
  const t = centuries(ms);
  const args = [
    297.8501921 + 445267.1114034 * t, 357.5291092 + 35999.0502909 * t,
    134.9633964 + 477198.8675055 * t, 93.272095 + 483202.0175233 * t,
  ];
  const sum = (terms) => terms.reduce((total, term) => total + term[4] * sinD(args.reduce((angle, arg, i) => angle + arg * term[i], 0)), 0);
  const lonDeg = 218.3164477 + 481267.88123421 * t + sum(MOON_LON);
  return toAngles(toEquatorial(lonDeg, sum(MOON_LAT), t));
}
