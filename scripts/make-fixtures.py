"""Write tests/fixtures/sky.json: reference values from astropy for tests/sky.test.mjs.

Offline: no IERS download, built-in ephemeris. The cases come from a seeded
generator, so the file is the same every run.

    python scripts/make-fixtures.py
"""

import json
import random
import warnings
from datetime import datetime, timedelta, timezone
from pathlib import Path

import astropy
import astropy.units as u
import numpy as np
from astropy.coordinates import (
    AltAz,
    EarthLocation,
    SkyCoord,
    get_body,
    get_sun,
    solar_system_ephemeris,
)
from astropy.time import Time
from astropy.utils import iers

iers.conf.auto_download = False
iers.conf.auto_max_age = None
iers.conf.iers_degraded_accuracy = "ignore"
solar_system_ephemeris.set("builtin")
warnings.filterwarnings("ignore", module="astropy")
warnings.filterwarnings("ignore", module="erfa")

N = 40
OUT = Path(__file__).resolve().parent.parent / "tests" / "fixtures" / "sky.json"
START = datetime(2027, 1, 1, tzinfo=timezone.utc)
MINUTES = 365 * 24 * 60
rng = random.Random(20270111)


def spread(low, high, i):
    """One value from the i-th of N equal slices of [low, high], so the range is covered."""
    step = (high - low) / N
    return round(low + step * (i + rng.random()), 4)


def shuffled(low, high):
    values = [spread(low, high, i) for i in range(N)]
    rng.shuffle(values)
    return values


def times():
    # One time in each fortieth of 2027, to the minute.
    out = []
    for i in range(N):
        minute = int(MINUTES / N * (i + rng.random()))
        out.append(START + timedelta(minutes=minute))
    return out


def ms(dt):
    return int(dt.timestamp() * 1000)


def astro_time(dts):
    return Time([d.replace(tzinfo=None) for d in dts], scale="utc")


def location(lat, lon):
    return EarthLocation.from_geodetic(np.array(lon) * u.deg, np.array(lat) * u.deg, 0 * u.m)


def stars():
    return shuffled(0, 360), shuffled(-80, 80)


def sun_cases():
    when, lat, lon = times(), shuffled(-70, 70), shuffled(-180, 180)
    t = astro_time(when)
    frame = AltAz(obstime=t, location=location(lat, lon), pressure=0 * u.hPa)
    alt = get_sun(t).transform_to(frame).alt.deg
    return [
        {"ms": ms(w), "latDeg": a, "lonDeg": o, "altDeg": round(float(h), 5)}
        for w, a, o, h in zip(when, lat, lon, alt)
    ]


def target_cases():
    when, lat, lon = times(), shuffled(-70, 70), shuffled(-180, 180)
    ra, dec = stars()
    t = astro_time(when)
    frame = AltAz(obstime=t, location=location(lat, lon), pressure=0 * u.hPa)
    alt = SkyCoord(np.array(ra) * u.deg, np.array(dec) * u.deg).transform_to(frame).alt.deg
    return [
        {"ms": ms(w), "raDeg": r, "decDeg": d, "latDeg": a, "lonDeg": o, "altDeg": round(float(h), 5)}
        for w, r, d, a, o, h in zip(when, ra, dec, lat, lon, alt)
    ]


def bjd_cases():
    """Forward from a known UTC time: BJD_TDB = JD(TDB) + barycentric light travel time.

    The observer is the Earth's centre, because bjdTdbToUtcMs takes no site.
    """
    when = times()
    ra, dec = stars()
    centre = EarthLocation.from_geocentric(0, 0, 0, unit=u.m)
    out = []
    for w, r, d in zip(when, ra, dec):
        t = Time(w.replace(tzinfo=None), scale="utc", location=centre)
        delay = t.light_travel_time(SkyCoord(r * u.deg, d * u.deg), kind="barycentric", ephemeris="builtin")
        bjd = (t.tdb + delay).jd
        out.append({
            "bjdTdb": round(float(bjd), 8), "raDeg": r, "decDeg": d,
            "utcMs": ms(w), "delaySec": round(float(delay.to_value(u.s)), 3),
        })
    return out


def moon_cases():
    when = times()
    ra, dec = stars()
    out = []
    for w, r, d in zip(when, ra, dec):
        t = Time(w.replace(tzinfo=None), scale="utc")
        moon = get_body("moon", t, ephemeris="builtin")
        sun = get_body("sun", t, ephemeris="builtin")
        star = SkyCoord(r * u.deg, d * u.deg, distance=1e6 * u.pc).transform_to(moon.frame)
        separation = moon.separation(star).deg
        # Illuminated fraction (1 + cos i) / 2, i = the Sun-Moon-Earth angle.
        elongation = sun.separation(moon).rad
        sun_au, moon_au = sun.distance.to_value(u.au), moon.distance.to_value(u.au)
        phase = np.arctan2(sun_au * np.sin(elongation), moon_au - sun_au * np.cos(elongation))
        out.append({
            "ms": ms(w), "raDeg": r, "decDeg": d,
            "separationDeg": round(float(separation), 4),
            "illumination": round(float((1 + np.cos(phase)) / 2), 5),
        })
    return out


def main():
    data = {
        "source": f"astropy {astropy.__version__}, builtin ephemeris, no refraction, scripts/make-fixtures.py",
        "sun": sun_cases(),
        "target": target_cases(),
        "bjd": bjd_cases(),
        "moon": moon_cases(),
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(data, indent=1) + "\n", encoding="utf-8", newline="\n")
    print(f"Wrote {OUT}: " + ", ".join(f"{k} {len(v)}" for k, v in data.items() if k != "source"))


if __name__ == "__main__":
    main()
