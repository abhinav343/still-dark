# Still Dark: architecture and contracts

This file is the contract between the parts of Still Dark: names, fields and signatures. A change goes through this file first.

## 1. What it is

**When the Sun comes up on your telescope, find one where it is still dark.**

A planet crossing its star dims it for a few hours. To time that properly you need the whole event, plus about an hour of steady light on each side. One telescope often cannot get it: dawn arrives, or the star sets. Still Dark finds the transits you can only half see, asks observatories at other longitudes whether they can take the rest, and builds the handover.

**Who it is for:** university observatories and amateurs who follow up exoplanet transits.

**Why agentic sites fit:** each observatory knows its own horizon, telescope limits, weather and free nights. No central database holds them. Each publishes a small site whose agent answers for itself, and any other site can ask it.

**How often this helps** (`npm run study`, 11 to 25 January 2027, six observatory locations, 216 planets of stars brighter than V 13.5, with transits at least 0.5% deep; star above 30°, Sun below -12°, one hour of baseline):

| | Transits |
|---|---:|
| At least partly visible from some site | 676 |
| Complete from one site | 125 |
| Complete only if sites hand over | 92 (73 with at least 20 shared minutes at every handover) |
| Complete from Ladakh alone | 20 |
| Complete from Ladakh with the other five places | 81 (65 with 20 shared minutes) |

This counts what the sky allows. It leaves out cloud, and real observatories would also need to agree.

**What already exists, and credit:** Swarthmore's Transit Finder and ExoClock's scheduler plan for one telescope at a time. tilepy can schedule several observatories, but it was built to follow up alerts such as gravitational waves. I found no tool that asks independent observatories.

## 2. Rules this must meet

| Source | Requirement | Where it is met |
|---|---|---|
| Stage 1 | `conformance/check_site.mjs` ends in `Result: PASS` on all four live sites | `npm run conformance` |
| Rules | Public site, free to test, up from 11 to 18 January 2027 | Cloudflare Pages |
| Rules | YouTube video under 2 minutes, shown in a browser, **explained by the entrant in person, not an AI voice** | User records it |
| Rules | At least one screenshot, text description, all in English | `docs/` |
| Spec 2.2 | Published network is resolved data only | `*.network.json` |
| Spec 3.1 | Arguments shown before any write | Every write is `irreversible` |
| Spec 3.2 | Consent before each third-party contact | Consent card, both paths |
| Spec 4 | Visitor's key goes only to the router they chose | Reference runtime, CSP |
| Spec 6 | Two-agent network, grounded capability, second origin, visible errors | Sections 5 to 8 |

Deadline: **11 January 2027, 21:30 IST.** Spec: MVP Profile 0.3, read at `cognizant-ai-labs/agentic-web` commit `3655714`. That repository changes often, so we pin this commit and re-run the newest checker before submitting.

## 3. Four sites, four origins

| Site | Network name | Role | Production origin | Local origin |
|---|---|---|---|---|
| Still Dark | `still_dark` | Planner. The entry. | `https://still-dark.pages.dev` | `http://127.0.0.1:8401` |
| Tenerife Dome (demo) | `tenerife_dome` | Partner | `https://tenerife-dome.pages.dev` | `http://localhost:8402` |
| New South Wales Dome (demo) | `nsw_dome` | Partner | `https://nsw-dome.pages.dev` | `http://localhost:8403` |
| Atacama Dome (demo) | `atacama_dome` | Partner | `https://atacama-dome.pages.dev` | `http://localhost:8404` |

- The three partners are **invented observatories at real places**, and each page says so in its header. Sky positions and weather are real; the telescopes and their bookings are not. No real observatory's name is used.
- All three come out of one generator, the **Dome Kit** (section 9), from one JSON file each. The kit is the reusable community tool.
- Network names differ because the runtime names a partner tool after the last part of its URL, and two equal names in one agent are an error.
- Pages.dev names look free (they did not resolve on 26 December). If one is taken, only `config/origins.json` changes.

## 4. Repository

`dist/` is generated and never edited or committed.

```text
still-dark/
  config/origins.json        local and production origins
  vendor/agentic-web/        pinned runtime, build scripts and checker; unchanged, Apache-2.0
  src/
    sky/                     astronomy, pure functions
    planner/                 transit search, handover, asking and holding
    data/                    planets (generated), places, map outline
    network/                 still_dark.hocon, agent-manifest.json, links.json, bridge
    site-actions.js          the planner's actions for its agents
    ui/                      the page
  kit/
    make-dome.mjs            makes a dome's site from one JSON file
    template/                the dome's network, actions, page and hold window
    domes/*.json             the three demo observatories
  scripts/                   build, serve, conformance, study, planet snapshot, test fixtures
  tests/                     unit, manifest, runtime, kit and safety tests; browser/ drives Chrome
  docs/                      kit and deploy guides
```

Licences: our code MIT; the vendored runtime keeps its Apache-2.0 licence, listed in `NOTICE`.

## 5. The planner's agent network (`still_dark`)

Fields follow the spec and the reference build script. `build_network.mjs` turns the `.hocon` into `still_dark.network.json` and writes `agent-mcp.json`, `.well-known/` and `bridge/`.

| Agent | Job | `tools` |
|---|---|---|
| `night_planner` (front) | Talks to the visitor, finds transits, explains why one is worth it, puts the chosen plan on the page | `handover_desk`, `website_get_night_state`, `website_find_transits`, `website_get_transit`, `website_use_plan` |
| `handover_desk` | Asks partners about one time window, then has site code join the answers | `website_get_transit`, `website_stitch_handover`, and the three partner network URLs |

Each agent takes one required string, `request`. No demo mode, no invented facts, no model arithmetic: times, altitudes and coverage come from tool results.

`agent-manifest.json`, required content:

```json
{
  "brand": "Still Dark",
  "networks": [{
    "name": "still_dark",
    "front_man": "night_planner",
    "hocon": "./still_dark.network.json",
    "description": "...",
    "tags": ["agentified-website", "astronomy"],
    "sample_queries": ["..."]
  }],
  "llm_router": {
    "base_url": "https://api.otari.ai/api/v1",
    "mock": false,
    "byok_router": "https://api.otari.ai/api/v1"
  },
  "allowed_peers": ["<three partner origins>"],
  "peer_policy": { "mode": "closed", "deny_origins": [], "note": "..." },
  "agent_mcp": { "protocol": "nsdeploy-agent-mcp/v1", "network": "still_dark", "front_man": "night_planner", "available": false, "reason": "..." },
  "theme": { "primary": "#1B1464" },
  "linking": { "protocol": "nsdeploy-link/v1", "exports": ["..."], "imports": [], "link_updates": { "mode": "browser-local" } },
  "deployment": { "mode": "static", "self_contained_runtime": true, "browser_mock": false, "direct_byok": true, "direct_mcp_requires_cors": true, "public_mcp_facade": false },
  "actions": {
    "version": 1,
    "module": "./site-actions.js",
    "bridge": "./bridge/action-bridge.html",
    "agentTools": ["get_night_state", "find_transits", "get_transit", "stitch_handover", "use_plan"]
  }
}
```

Default model hint: `alibaba/qwen3.8-flash`, the model the challenge's own examples use on Otari. The visitor can choose another provider in the runtime's settings panel.

### Planner actions

All times are UTC ISO strings to the minute, such as `2027-01-14T21:35Z`. Each result also has a local-time label.

| Action | Effect | Input | Result |
|---|---|---|---|
| `get_night_state` | read | none | `{today, home: {label, minAltDeg}, limits, partners: [{id, label, url}], plan}`. **No coordinates.** |
| `find_transits` | read | `{fromDate, nights (1-14), show: "all"\|"need_partner"\|"complete", maxVmag?, minDepthPct?}` | up to 12 of `{transitId, planet, star, vmag, depthPct, window, homeCoverage, homeSegments, timingUncertaintyMin, whyPartial}` and the total count |
| `get_transit` | read | `{transitId}` | the above plus `ra, dec, ingress, mid, egress, gaps, moon, reference` |
| `stitch_handover` | read | `{transitId, answers: [{partnerId, segments: [{start, end}], cloudPct?}]}` | `Handover`, section 6 |
| `use_plan` | irreversible | `{transitId, handoverId}` | `{ok: true, plan}`, without the place the plan was made for. Dialog: "Put this plan on the page?" |

A refusal returns `{ok: false, reason, field}` and changes nothing. A throw means "outcome unknown".

### Partner request

One or two sentences, under 140 characters, so the consent card shows all of it:
`RA 154.908 Dec -9.806, V 12.3, depth 2.6%. Can you observe 2027-01-14 21:35 to 2027-01-15 00:50 UTC?`

It never holds the visitor's name, location or observatory.

## 6. Code contracts

### `src/sky/` (pure, no DOM, no network)

```js
// Angles in degrees, times as JavaScript milliseconds UTC.
bjdTdbToUtcMs(bjdTdb, raDeg, decDeg) -> ms        // barycentric light travel time and TDB-UTC
sunAltitude(ms, latDeg, lonDeg) -> deg
targetAltitude(ms, raDeg, decDeg, latDeg, lonDeg) -> deg
moon(ms, raDeg, decDeg) -> { illumination: 0..1, separationDeg }
observable({ startMs, endMs, raDeg, decDeg, site, stepMs = 60000 }) -> [{ startMs, endMs }]
// site = { latDeg, lonDeg, minAltDeg, maxSunAltDeg }
```

Tolerances against astropy: altitude 0.1°, transit mid-time 10 s, Moon separation 1°.

### `src/planner/`

```js
findTransits(planets, site, options) -> { total, transits: Transit[] }
stitch(transit, homeSegments, answers, directory) -> Handover
askDome(partner, question, { onConsent, signal }) -> DomeAnswer
```

```js
Handover = {
  handoverId, transitId,
  legs: [{ observer: "home" | partnerId, start, end, cloudPct }],
  coveragePct, gaps: [{ start, end }],
  overlaps: [{ from, to, minutes, enough }],   // enough = at least 20 minutes
  checks: [{ partnerId, agrees, note }],
  verdict: "complete" | "partial" | "no_help"
}
```

- **Window:** from 60 minutes before the transit starts to 60 minutes after it ends.
- **Overlap:** two telescopes need shared minutes to put their brightness on one scale. Under 20 minutes is flagged, not hidden. When the same two telescopes hand over twice, both handovers are listed.
- **Partner answers are checked.** The planner recomputes the star's and the Sun's altitude from its own bundled directory of partner locations. A claim that disagrees by more than 5 minutes is marked and left out of the coverage.
- **Stale timings.** Uncertainty is `sqrt(errT0² + (N × errP)²)`. Above 15 minutes the page says that the event may fall outside the window.

### Two ways to run it, one set of functions

| | No key | With a key |
|---|---|---|
| Who decides | The visitor presses buttons | The agents |
| Partner contact | `askDome` uses the runtime's `ActionBridgeClient` directly | The runtime loads the partner's network |
| Consent card per partner | Yes, ours, same facts | Yes, the runtime's |
| Result | The same `Handover` from the same `stitch` | The same |

**There is no fake AI.** The no-key mode is the real planner with real partner answers. It is labelled "Without AI", so judges can test the whole path free and nothing shown is scripted.

### Page events (planner to UI)

`src/planner/store.js` exports one `store` with `getState()`, `subscribe(fn)` and `dispatch(type, payload)`.
Types: `home/set`, `search/run`, `transit/select`, `ask/start`, `ask/consent`, `ask/answer`, `ask/declined`, `ask/failed`, `handover/ready`, `plan/use`, `plan/clear`.
Site actions and page buttons both go through it, so the page always shows what the agents did.

### Error states the page must show

| State | Message must say |
|---|---|
| No key | The planner works without one; the chat needs one |
| Consent declined | Nothing was sent to that site |
| Partner unreachable or bridge timeout | Which one, and that the others still count |
| Partner says no | Its reason: daylight, star too low, too faint, already booked |
| Weather unavailable | Cloud unknown; the sky geometry still holds |
| No transits found | Which limit removed the most |
| Limit reached or cycle | The runtime's own reason |
| Hold window closed after the request was sent | Outcome unknown, check the dome's page |
| Hold window never opened, or the dome turned the site away | Nothing was held |
| Forecast cloud of 70% or more | That telescope's part may be lost |

## 7. Partner network (from the Dome Kit)

One agent, `<name>_desk`, with these actions. Reads are shared with every site; the write only with the origins listed in the dome's JSON.

| Action | Effect | Input | Result |
|---|---|---|---|
| `get_dome` | read | none | `{label, demo, area, apertureCm, limits}` |
| `check_window` | read | `{raDeg, decDeg, vmag, depthPct, start, end}` | `{canHelp, segments, reasons, cloudPct, weatherSource}` |
| `hold_time` | irreversible | `{raDeg, decDeg, start, end, vmag?, depthPct?}` | `{reference, start, end}` |

`hold_time` opens the dome's own window. The visitor checks the details there and types any contact name there, so it never passes through an agent. A demo hold is kept in that browser only, and the window says so.

Browsers keep a site's storage apart when another site opens it in a frame. So a dome's own page sees the times held there, but its answer to the planner does not. The planner makes up for the holds made with its own button: it takes that time out of the dome's next answer about another star and says why. It cannot do this for a hold made in the chat. A dome with a real booking system would not have this limit.

A window may last up to 26 hours. Time that is already past is neither offered nor held.

Weather is Open-Meteo's hourly cloud cover (no key, browser access allowed, 16-day range), attributed on each page. Beyond the forecast range `cloudPct` is `null`.

## 8. Privacy and security

- **Home location** can be someone's house. The coordinates and the place's name stay in `localStorage` and in site code. Partners get neither. The page's own buttons ask about the whole transit window, which gives nothing away. The assistant may ask only about the part home cannot see, so that question can hint at when dawn comes at home, and the consent card shows it in full, unless the visitor chose "Always allow" for that partner. The visitor's agents, and so their model provider, get the times each star is visible from home. A rough position can be worked out from enough of those, and the page says so. The planner fetches home weather with coordinates rounded to 0.1°.
- **The key** is handled only by the reference runtime. Our code never reads it.
- **CSP** on every page: own scripts only, no inline script, Trusted Types for the runtime's own policy only, `connect-src` limited to self, the supported model routers, Open-Meteo and the partner origins; `frame-src` limited to the partner origins. `bridge/` may be framed by any site.
- **CORS:** `Access-Control-Allow-Origin: *` on the public agent files. Cloudflare Pages adds it to every file, which is harmless here because every file is public.
- `eval`, and `innerHTML` with outside text, are not allowed in our code. Tests search for both.
- No analytics, no third-party scripts, fonts self-hosted under open licences.

## 9. Dome Kit (the community tool)

```shell
node kit/make-dome.mjs my-observatory.json --out my-site/
```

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

The generator checks every field, refuses unknown ones, and writes a static site that passes the Stage 1 checker. Any observatory can edit one file and host the result free.

## 10. Data

`scripts/fetch-planets.mjs` reads the NASA Exoplanet Archive table `ps` with `default_flag=1`, so each planet's numbers come from one paper. The composite table mixes papers and is not used.

- Kept: V under 13.5, depth at least 0.4%, with period, mid-time and duration.
- `pl_tsystemref` decides the time conversion. Rows marked only `JD` are dropped; an unlabelled `BJD` is treated as BJD-TDB and flagged.
- Each planet keeps its paper's link. The page carries the archive's acknowledgement.
- The file is a dated snapshot, because the archive's servers do not send a CORS header.

## 11. Design direction

**Yellow is daylight, ink is darkness, and you work inside the ink.** A flat world map is the page: saturated yellow, with the night side a hard-edged ink shape that moves as you drag through the transit. Each telescope's leg is a thick bar in vermilion or cyan that ends where dawn cuts it. Large condensed type. No starfield photos, gradients, card grids or dark dashboard.

Works at 375 px wide, by keyboard, and with reduced motion. Colour is never the only signal.

## 12. Build and tests

| Command | Does |
|---|---|
| `npm run build -- --env local\|prod` | Assembles `dist/` and runs `build_network.mjs` for each site |
| `npm run serve` | Serves the four sites on their local origins |
| `npm test` | Unit, manifest, runtime and kit tests, in parallel |
| `npm run conformance` | The judges' checker on all four sites, in parallel |
| `npm run study` | Recomputes the table in section 1 |

Tests must cover: sky functions against astropy; every manifest and network field against the spec; both agents running on a scripted model through the real runtime; a denied origin, a declined card, a dead partner, a false partner claim, a malformed network and an exceeded limit, each with a visible error; no key and no home location in any request to a partner.

## 13. Hosting

Four Cloudflare Pages projects on the free plan, uploaded as static files, headers in `_headers`. No functions, no database and no payment method, so nothing can bill. Publishing, creating the projects and the GitHub repository each wait for the user's yes.

## 14. Known limits

- The demo domes are not real telescopes. Real use needs real observatories to publish a site.
- A handover is a plan. It cannot promise clear sky or combine the measurements.
- A partner call costs the visitor model tokens. The runtime allows 4 partner calls and 90 seconds per message; we use at most 3.
- Horizon is a single minimum altitude, not a profile.

## 15. How the parts fit

### Built layout

`scripts/build.mjs` flattens the sources, so **UI files import by their built path**, not their source path.

```text
dist/still_dark/   index.html styles.css app.js map.js site.js fonts/   from src/ui/
                   still_dark.hocon agent-manifest.json links.json bridge/bridge-actions.js   from src/network/
                   sky/ planner/ data/ weather.js site-actions.js        from src/
                   data/partners.json _headers runtime/                  written by the build
dist/<dome>/       index.html styles.css dome-page.js hold-view.js site.js fonts/   from kit/template/ui/
                   <network>.hocon agent-manifest.json links.json site-actions.js dome-logic.js bridge/bridge-actions.js   from kit/template/network/
                   sky/ weather.js dome.json _headers runtime/           written by the kit
```

The shared source files are `src/weather.js`, `src/data/land.json` (outline rings, `[[lon, lat], ...]`), `src/data/places.json`, `src/data/planets.json`.
Tokens: `@@origin.<network>@@` in planner files (filled by the build); `@@dome.<field>@@` in kit template files (filled by the kit, HTML-escaped in `.html`).

### Modules

```js
// src/weather.js
cloudCover({ latDeg, lonDeg, startMs, endMs, fetchImpl }) -> { pct: number|null, source, reason: string|null }   // never throws

// src/planner/store.js
store.getState(); store.subscribe(fn) -> unsubscribe; store.dispatch(type, payload)

// src/planner/api.js: the only planner module the UI and site actions call. Browser and Node safe.
await ready()                                   // loads planets, partners, places, saved home
setHome({ label, latDeg, lonDeg, minAltDeg, maxSunAltDeg }) -> { ok, reason?, field? }
search({ fromDate, nights, show, maxVmag, minDepthPct }) -> { ok, total, transits }
getTransit(transitId) -> TransitDetail | { ok: false, reason }
selectTransit(transitId)
partnerQuestion(transitId) -> { text, args }    // text is under 140 characters
askPartner(partnerId, { consent, signal }) -> DomeAnswer   // consent({ partnerId, label, origin, text }) -> Promise<boolean>
stitchFor(transitId, answers) -> Handover       // remembered by handoverId
usePlan({ transitId, handoverId }) -> { ok, plan } | { ok: false, reason, field }
holdLeg({ transitId, leg }) -> { status: "held"|"refused"|"unknown", reference, reason }   // opens the dome's own window, no AI
clearPlan(); planIcs(plan) -> string            // calendar file text
nightTrack(transitId) -> [{ ms, sunLonDeg, sunLatDeg }]   // for drawing the night side
```

`transitId` is `<planet-slug>@<epoch number>`, such as `wasp-43-b@7204`, so it can be rebuilt from the id alone.

### Store state

```js
{
  home: { label, latDeg, lonDeg, minAltDeg, maxSunAltDeg },
  search: { status: "idle"|"running"|"done"|"error", options, total, transits, note },
  selected: TransitDetail | null,
  asks: { [partnerId]: { status: "idle"|"consent"|"asking"|"answered"|"declined"|"failed", answer, reason } },
  handover: Handover | null,
  plan: { transit, handover, home: { label, lonDeg, timeZone? }, createdAt } | null,   // the place it was made for
  holds: { [leg]: { status, reference, reason } }
}
DomeAnswer = { partnerId, status: "answered"|"declined"|"failed", canHelp, segments, reasons, cloudPct, weatherSource, reason }
```

- First visit: home is the example "Ladakh, India (example)", so the page works at once. The page says it is an example.
- Read actions called by an agent do not change the page. Only `use_plan` does, after its dialog.
- With no key, the handover is stitched again each time a partner answers.

### Kit

```js
// kit/make-dome.mjs
export async function makeDome({ config, outDir }) -> { network, outDir, log }   // throws Error listing every config problem
```

The kit calls `headersFor` from `scripts/headers.mjs` and the vendored `build_network.mjs`.

```js
// kit/template/network/dome-logic.js: pure rules plus weather and holds
checkWindow(dome, args) ; holds.list() ; holds.add({ raDeg, decDeg, start, end, contact }) -> { reference, start, end }
// kit/template/ui/hold-view.js: draws the form in the dome's own window
showHoldForm({ dome, request }) -> Promise<{ confirmed: boolean, contact: string }>
```

Hold references are random, such as `TD-7K2M9`. The contact name stays in that browser and is never returned.

### Planner as a partner

The planner's own bridge shares `get_night_state` (dates, limits and partners only), `find_transits`, `get_transit` and `stitch_handover` with every site (`callerOrigins: ["*"]`). There is no visitor home there, so `find_transits` on the bridge reports transits the three domes can cover between them.

### Duplicate agent names

The specification asks a caller to reject a network that defines two agents with one name. The pinned runtime does not check this. The build and the kit refuse such a network of our own, and `src/ui/site.js` refuses a partner's before it runs.

### Chat mount

Both kinds of page use the reference layout ids from `vendor/.../templates/assistant-section.html` and `templates/site.js`, so the judges' checker can drive them.
