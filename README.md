# Still Dark

A planet passing in front of its star dims the star for a few hours. Astronomers record that dip to keep the planet's timing up to date, but dawn often comes, or the star sets, before it is over. Still Dark finds an observatory further around the Earth where it is still dark, asks it to take the rest, and shows who watches when.

It is for university observatories and amateurs who follow exoplanet transits. To time one well you need the whole dip and about an hour of steady light on each side, and one telescope often cannot get all of that.

I counted the transits of 216 planets over the two weeks from 11 January 2027, for six places around the world. 125 could be seen in full from one place. Another 92 could be seen in full only by two or more places taking turns, and 73 of those have at least 20 shared minutes at every handover. For Ladakh, the count goes from 20 alone to 81 with the other five places, or 65 with enough shared minutes. With only my three demo domes it goes from 20 to 55. This counts what the sky allows, not cloud. `npm run study` prints the full table. The page runs the same count for any place you pick, in your browser.

The live site is at https://still-dark.pages.dev. Three partner sites come with it. They are demo observatories I invented, placed at real locations:

- Tenerife Dome: https://tenerife-dome.pages.dev
- New South Wales Dome: https://nsw-dome.pages.dev
- Atacama Dome: https://atacama-dome.pages.dev

Each partner page says that it is a demo.

I built this for the Open Agentic Web Challenge. Every observatory knows its own horizon, telescope limits, weather, closed nights and bookings, and I know of no central database that holds them all. So each observatory publishes a small site with its own agent, and any other site can ask that agent a question. I found no tool that asks independent observatories to fill each other's gaps. Swarthmore's Transit Finder and ExoClock's scheduler plan for one telescope at a time. tilepy can schedule several observatories, but it was built to follow up alerts such as gravitational waves, not planet transits.

## How it works

```mermaid
flowchart TD
    subgraph Visitor's browser
        Page[Still Dark page] --> Planner[Planner: sky maths, transit search, handover]
        Page --> Night[night_planner agent]
        Night --> Desk[handover_desk agent]
        Desk --> Consent{Consent card for each partner}
    end
    Consent -->|approved| Tenerife[Tenerife Dome bridge]
    Consent -->|approved| NSW[New South Wales Dome bridge]
    Consent -->|approved| Atacama[Atacama Dome bridge]
    Night -->|model calls| Router[Free model at Cloudflare, or the visitor's own provider]
```

The visitor's browser runs the planner's two agents. The front agent talks to the visitor and finds transits. The second agent asks partners about one time window. Before a question goes to a partner, the visitor sees a consent card with the question in full. In the chat they can pick "Always allow" for one partner. Later questions to it then go without a card, until the page is loaded again. Each partner runs on its own web address and answers through a small bridge on that address.

By default the chat uses a free model and no key. If the visitor adds a key, it goes only to the provider they chose. The partners never get the key, and they never get the visitor's home location. The visitor's own agents do not get the coordinates either, but they see when each star is visible from home, and that hints at roughly where it is. The planner checks each partner's answer against its own copy of the partner's location, so a wrong claim is marked and left out.

### A second opinion from another team

A handover rests on one claim: that it is dark at each dome while it observes. My page works that out itself, so it can also ask someone who works it out differently. [Holovessel](https://aphrogenes.com/holovessel/) is another team's site for the same challenge, and it uses the astronomy-engine library. Press "Get a second opinion" under a handover, or ask for one in the chat. For each dome, Holovessel then says how high the Sun is at the brightest moment of its part, and the page compares that with its own figure.

You see the exact questions first. They hold the domes' public positions and a time, never your place. Holovessel counts the bending of light by air and my page does not, so up to 0.7 degrees of difference is normal. The plan does not depend on the answer: if Holovessel is down, the page says so and the plan stays.

The question goes to Holovessel's public MCP server. The runtime would offer a chat agent every tool of such a server, including one that writes. So no agent here lists the server. They get one action of this page, which can only ask that one question, after a dialog.

## Try it

You can try the whole path without a key. Open https://still-dark.pages.dev. The page starts with an example home in Ladakh, India, so it works at once. Press the buttons to find a transit, ask the domes, build a handover, and hold time in a dome's own window. The page is labelled "Without AI" in this mode, and every answer comes from the real planner and the real partner sites.

The agents work without a key too. Scroll to "Ask the assistant" and type, for example, "Find a transit in the next 14 nights that needs a partner, ask the domes who can take the rest, and show me the handover." Then say "Put that plan on the page."

That chat runs on Gemma 4 26B, an open model, on Cloudflare's Workers AI. The site asks it through a small function, [src/llm/worker.js](src/llm/worker.js). The function answers only this project's agents, on this page. It fixes the model and the length of a reply, limits each visitor, and keeps nothing. It runs on Cloudflare's free plan, so all visitors share a daily limit. In my tests that is about 12 to 16 full handovers a day. After that the chat says so, and everything else on the page still works.

You can use your own key instead, in "AI model settings and key". The default provider is then Otari, with `alibaba/qwen3.8-flash`. Your key goes only to the provider you pick.

A small model sometimes says it did something when it did not. So the page compares what the chat says with what really ran. If the chat claims a plan was saved and none was, the page says so and offers the real button.

## Run it locally

You need Node.js 22 or newer. There are no packages to install.

```shell
npm run build
npm run serve
```

Then open http://127.0.0.1:8401. The build writes four sites to `dist/`, and the server runs them on their local addresses: 127.0.0.1 on port 8401 for the planner, and localhost on ports 8402 to 8404 for the three partners.

```shell
npm test
npm run smoke
npm run conformance
```

`npm test` runs the unit, manifest, runtime and kit tests. `npm run smoke` walks through the built sites in Chrome, with a scripted model in place of a real one. It also makes a dome with the form, runs it as its own site and asks it a question. `npm run conformance` runs the same checker the judges use on all four sites. Both need Chrome or Chromium installed.

## Where things are

- `agent-manifest.json` is the site's settings for the agents. It lists the tools each agent may use, the partner origins it may contact, and the model router. Its source is in `src/network/`, and after the build it is in `dist/still_dark/`.
- `still_dark.network.json` is the agent network, built from `src/network/still_dark.hocon`.
- `runtime/` is the browser runtime that runs the agents in the visitor's browser. It is Cognizant AI Labs' reference runtime, copied unchanged from `vendor/agentic-web/skills/agentify-website/runtime/`.
- `src/sky/` has the astronomy functions. `src/planner/` has the transit search, the handover and the partner questions.
- `src/data/planets.json` is a dated snapshot from the NASA Exoplanet Archive.

## The Dome Kit

The three partners are made by the Dome Kit. There are two ways to use it, and both make the same files.

**On the page.** Fill in the form under [Open your own dome](https://still-dark.pages.dev/#join). It shows how many more transits your telescope would complete with the demo domes, and how it would answer the question on the page. Then it gives you the whole site as a ZIP file. Your browser makes the files, so nothing you type is sent anywhere.

**On the command line.** Write one JSON file with your location, your limits and the nights you are closed, then run:

```shell
node kit/make-dome.mjs my-observatory.json --out my-site/
```

The output is a static site with its own agent and page. You can host it for free on a static host that reads a `_headers` file, such as Cloudflare Pages. The details are in [docs/kit.md](docs/kit.md).

## Limits

- The demo domes are not real telescopes, and no real observatory has joined yet. Joining takes one form and free hosting.
- A handover is a plan. It cannot promise clear sky, and it cannot combine the measurements.
- A partner call costs the visitor model tokens. The runtime allows four partner calls and 90 seconds per message, and Still Dark uses at most three partner calls.
- The horizon is a single minimum altitude, not a profile of the land around the telescope.
- The domes have no server, so a held time is kept only in the visitor's browser. A real observatory would connect its own booking system.

## Data and credits

- Planet data comes from the NASA Exoplanet Archive. The site carries the archive's acknowledgement.
- The free chat runs on Google's Gemma 4 26B, on Cloudflare Workers AI.
- The second opinion on the Sun comes from Holovessel, by another team. Only its numbers are used.
- Weather comes from Open-Meteo, which is licensed under CC BY 4.0. Each page credits it.
- The map outline comes from Natural Earth, through the world-atlas package.
- The typeface is Sofia Sans, under the SIL Open Font License 1.1.

I built Still Dark with [Claude Code](https://claude.com/claude-code), Anthropic's coding assistant. It helped with the code, the tests, the design and the writing.

The agent runtime and the conformance checker come from the agentic-web repository by Cognizant AI Labs, under Apache 2.0. [NOTICE](NOTICE) lists each part and its licence.

Still Dark's own code is under the MIT licence. See [LICENSE](LICENSE).
