# Making your own observatory site with the Dome Kit

The Dome Kit builds a small static site for one observatory. The site shows your location, your limits and your closed nights. It has its own agent, which answers questions about your telescope and can hold a time window for a visitor. Any Still Dark planner can ask it.

The three demo domes in this repository are made by the kit from one JSON file each. You can use the same tool for your own observatory.

## The quick way: the form

Open https://still-dark.pages.dev/#join, fill in the form and press **Make my site**. You get a ZIP file with the whole site. Unzip it and put the folder on your host. You need no Node.js and no copy of this repository.

The form makes the same files as the command line below. It sets two fields for you: `network` comes from the name, and `holdCallers` is empty, so no planner can hold a time with you yet. To change either, take the `dome.json` from your download and use the command line.

Your site shows the position you gave, so round it if you do not want the exact spot to be public.

## What you need for the command line

- Node.js 22 or newer. The kit has no packages to install.
- A JSON file that describes your observatory (below).
- A free static host that reads a `_headers` file, such as Cloudflare Pages. See [deploy.md](deploy.md) for the steps.

## Build the site

```shell
node kit/make-dome.mjs my-observatory.json --out my-site/
```

The kit checks every field in your file. It refuses unknown fields. If something is wrong, it stops and lists every problem, so you can fix them all at once. When the check passes, it writes the site into `my-site/`. The site has its own agent network, its page, its weather code and a `_headers` file.

Upload the contents of `my-site/` to your host. The site runs in the visitor's browser, so your host only serves files. It must also send the headers in `_headers`, or other sites cannot ask yours.

## The configuration file

Here is the example for the Tenerife demo dome:

```json
{
  "network": "tenerife_dome",
  "label": "Tenerife Dome",
  "demo": true,
  "area": "Tenerife, Spain",
  "latDeg": 28.3, "lonDeg": -16.5,
  "minAltDeg": 30, "maxSunAltDeg": -12,
  "apertureCm": 40, "faintestVmag": 13.5, "minDepthPct": 0.4,
  "closedNights": ["2027-01-20"],
  "holdCallers": ["https://still-dark.pages.dev"]
}
```

Every field is required except `closedNights` and `holdCallers`. Use a plain JSON file with no comments. `label` and `area` may hold letters in any language, digits, spaces and `. , ' & ( ) / -`.

| Field | Type | Meaning | Example |
|---|---|---|---|
| `network` | string | The name of your agent network. Use 3 to 40 lowercase letters, digits and single underscores, starting with a letter. Two agents with the same name in one planner are an error, so pick a name that only your observatory uses. | `"tenerife_dome"` |
| `label` | string | The name shown in the page header and to the visitor. | `"Tenerife Dome"` |
| `demo` | boolean | `true` if the observatory is invented, or for a test. The page then says it is a demo. Set `false` for a real observatory. | `true` |
| `area` | string | Where the observatory is, in words. Shown on the page. | `"Tenerife, Spain"` |
| `latDeg` | number | Latitude in degrees. North is positive, from -90 to 90. | `28.3` |
| `lonDeg` | number | Longitude in degrees. East is positive, from -180 to 180. | `-16.5` |
| `minAltDeg` | number | The lowest altitude above the horizon, in degrees, at which your telescope can observe a target. The site uses one value for the whole sky, not a profile. | `30` |
| `maxSunAltDeg` | number | The Sun must be below this altitude, in degrees, for your site to count as dark. `-12` means nautical twilight is over. | `-12` |
| `apertureCm` | number | Telescope aperture in centimetres. Shown on the page and returned by the `get_dome` action. | `40` |
| `faintestVmag` | number | The faintest star you can observe, as a V magnitude. Fainter targets are not offered. | `13.5` |
| `minDepthPct` | number | The shallowest transit you will take, as a percentage of the star's light. | `0.4` |
| `closedNights` | array of strings | Nights when the observatory is closed, as `YYYY-MM-DD`. Use `[]` if there are none. | `["2027-01-20"]` |
| `holdCallers` | array of strings | The web addresses (origins) of the planners allowed to hold a time with you. Each one is `https://` plus the host, with no path. Only these origins can write to your site. | `["https://still-dark.pages.dev"]` |

A few notes on the values:

- The weather for your site comes from Open-Meteo, with no key needed. Your page credits Open-Meteo. Beyond the 16-day forecast range, cloud cover is unknown, and the page says so.
- Times in the agent's answers are UTC. The page also shows local time.
- `holdCallers` is the only write permission. Read requests are open to any site. Keep this list short.

## What the site does

The site offers three actions to the agent:

- `get_dome` returns your label, area, aperture and limits.
- `check_window` takes a target and a time window, and returns whether you can help, the segments you can cover, the reasons if you cannot, and cloud cover where it is known.
- `hold_time` opens your own hold window for a time. The visitor checks the details and types any contact name in your page, not in the agent chat. The result is a reference such as `TD-7K2M9`.

The kit's site has no server, so a hold is kept in the visitor's browser only, and the hold window says so. Until you connect a booking system, a hold reaches nobody. If you do not want holds yet, set `holdCallers` to `[]`.

## Let a planner ask you

If you want this Still Dark planner to ask you about transits, open an issue on the repository with your site's address. If you run your own copy of the planner, make these changes and build it again:

1. Add your settings file to `kit/domes/` and your origin to `config/origins.json`, both under your network name. The planner checks your answers against the place and limits in that file, so a claim that disagrees with them is marked and left out.
2. Add your origin to `allowed_peers` in `src/network/agent-manifest.json`.
3. In `src/network/still_dark.hocon`, add your network address, such as `https://my-observatory.example/my_observatory`, to the tools of `handover_desk` and to `link_labels`, and name your network in its instructions.

Then the planner's agents can ask you about a time window. Each question still shows the visitor a consent card first.

## Let a planner hold time

A hold is a request to reserve a window. To allow holds from a planner:

1. Put the planner's origin in `holdCallers`, as in the example above.
2. Rebuild the site with the kit.

When a visitor asks the planner to hold a time with you, the planner's agent calls `hold_time`. Your site opens its own hold window, where the visitor checks the details and types any contact name. Your site then returns only the reference and the time window. The contact name never goes through the planner or the agent. The planner never sees it.

## Change it for a real booking system

The demo domes do not book anything. A real observatory would connect the hold to its own system. The place to change is `dome-logic.js` in your output folder, which has the `holds` functions.

- Make this change on a copy, or keep it in version control. Running the kit again writes `dome-logic.js` and `_headers` afresh.
- If your booking system is on another address, add that address to `connect-src` in `_headers`, or the browser blocks the call.
- Replace the local holds store with a call to your booking system. Keep the function's return value the same: a reference, a start and an end.
- Keep the `hold_time` action marked as irreversible. The visitor must confirm before anything is held.
- Keep the contact name out of anything the agents or the planner can read. Send it from your own page to your own system.
- Check every request your system gets. Accept only the origins in `holdCallers`, and check the time window against your own rules.
- Run the checker on your live site after any change: `node vendor/agentic-web/conformance/check_site.mjs https://my-observatory.example/`. It must end in `Result: PASS`.

If your booking system needs a login, keep the login in your own page. Never put it in the agent's files.
