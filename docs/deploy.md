# Publishing the four sites

Still Dark is four sites: the planner and three demo domes. Each one goes to its own Cloudflare Pages project on the free plan. You upload the built files directly. The three domes are files only. The planner also has one small Pages Function, for the free chat, which uses Workers AI. There is no database, and the free plan needs no payment method.

**Stay on the Workers Free plan.** There, Workers AI stops with an error after 10,000 neurons a day and never charges. On the Workers Paid plan, Cloudflare bills anything above that.

| Site | Build folder | Pages project | Address |
|---|---|---|---|
| Still Dark (planner) | `dist\still_dark` | `still-dark` | https://still-dark.pages.dev |
| Tenerife Dome (demo) | `dist\tenerife_dome` | `tenerife-dome` | https://tenerife-dome.pages.dev |
| New South Wales Dome (demo) | `dist\nsw_dome` | `nsw-dome` | https://nsw-dome.pages.dev |
| Atacama Dome (demo) | `dist\atacama_dome` | `atacama-dome` | https://atacama-dome.pages.dev |

The address of each project must match `prod` in `config/origins.json`. The sites refer to each other by those addresses, so do not change one without the others.

## 1. Build the production files

From the repository folder, in PowerShell:

```powershell
npm run build -- --env prod
```

This writes the four folders above into `dist\`. Each folder holds its own `_headers` file at the top level. Upload the folders as they are. Do not zip them.

Check the build before you upload. The log says `built for prod` for each site, and any warning is printed under it.

## 2a. Publish by dragging the folders (dashboard)

Do this once for each of the four sites.

1. Create a free Cloudflare account if you have none, and confirm the email address. Then sign in to the dashboard. Stay on the free plan. It needs no payment card.
2. Go to **Workers & Pages**, then **Create application**. Find the way to make a Pages project by dragging and dropping files. The labels change now and then.
3. Enter the project name from the table, for example `still-dark`. Create the project.
4. Drag the folder `dist\still_dark` into the upload box. Drag the folder itself, so that `_headers` sits at the top level of the upload.
5. Deploy. When it finishes, open the address shown, and check that it matches the table.
6. Repeat for `tenerife-dome` with `dist\tenerife_dome`, `nsw-dome` with `dist\nsw_dome`, and `atacama-dome` with `dist\atacama_dome`.

## 2b. Publish with Wrangler (command line)

Wrangler is Cloudflare's command-line tool. `npx` fetches it from npm the first time you run it. This is the only package download the process needs.

Sign in once. This opens a browser window, where you sign in yourself:

```powershell
npx wrangler@4 login
```

If PowerShell says that running scripts is disabled, type `npx.cmd` instead of `npx`.

Create the four projects, then deploy each folder to production:

```powershell
npx wrangler@4 pages project create still-dark --production-branch main --force
cd deploy\still-dark
npx wrangler@4 pages deploy --branch main
cd ..\..

npx wrangler@4 pages project create tenerife-dome --production-branch main --force
npx wrangler@4 pages deploy dist\tenerife_dome --project-name tenerife-dome --branch main

npx wrangler@4 pages project create nsw-dome --production-branch main --force
npx wrangler@4 pages deploy dist\nsw_dome --project-name nsw-dome --branch main

npx wrangler@4 pages project create atacama-dome --production-branch main --force
npx wrangler@4 pages deploy dist\atacama_dome --project-name atacama-dome --branch main
```

The planner is deployed from `deploy\still-dark`, because its `wrangler.jsonc` connects the free chat to Workers AI. If you publish by dragging the folder instead, add that in the dashboard: open the project, then **Settings**, **Bindings**, **Add**, **Workers AI**, with the variable name `AI`, and deploy again.

To try the free chat on your own computer, run `npx wrangler@4 pages dev --ai AI --ip 127.0.0.1 --port 8401` in `deploy\still-dark` after a local build. It uses the same daily allowance.

`--force` makes a Pages project. Without it, recent versions of Wrangler try to use Cloudflare Workers instead, and stop with an error. `--branch main` makes each deployment the production one. Run the `project create` line only once per project. If a project already exists, Wrangler reports that, and you can go straight to the `deploy` line.

## If an address is taken

Pages addresses are shared by everyone, so a name such as `tenerife-dome` may already be in use. Cloudflare then adds a few characters to your address. Compare each address with the table after the first deployment. If one differs:

1. Note the address you got, for example `https://tenerife-dome-ab1.pages.dev`.
2. Edit `config/origins.json` and change the `prod` address for that site to match. Change only the `prod` block.
3. Rebuild. The planner and the domes both write the addresses they use, so rebuild all four sites with `npm run build -- --env prod`.
4. Publish all four sites again from the new build, to the same projects.

Only `config/origins.json` changes. Nothing else in the source is edited by hand.

## Verify the live sites

Run the checker on all four live sites. It needs Chrome or Chromium installed. It reads the public files and opens each page as a visitor would:

```powershell
npm run conformance -- --env prod
```

Each site must end in `Result: PASS`. The full report for each site is written to `private\conformance-prod-<network>.log`.

Check the headers. In PowerShell, use `curl.exe`, because `curl` there is a different command.

```powershell
curl.exe -sI https://still-dark.pages.dev/agent-manifest.json
```

The response must include `access-control-allow-origin: *`. The public files are `agent-manifest.json`, `still_dark.network.json`, `links.json`, `agent-mcp.json`, and the two `.well-known` files.

Check that a partner allows the planner's origin to read its public files:

```powershell
curl.exe -sI -H "Origin: https://still-dark.pages.dev" https://tenerife-dome.pages.dev/tenerife_dome.network.json
```

Check the page's security policy and the bridge:

```powershell
curl.exe -sI https://still-dark.pages.dev/
curl.exe -sIL https://tenerife-dome.pages.dev/bridge/action-bridge.html
```

Cloudflare sends the second address on to the same page without `.html`, and `-L` follows it. The page must send `content-security-policy`. The bridge must not carry a `content-security-policy` with a `frame-ancestors` limit, so that the planner can load it in a hidden frame.

## Other hosts

Use a host that reads the `_headers` file with Cloudflare's rules, including lines that start with `!`, which remove a header set by an earlier rule. The bridge folder needs them. I have only planned for Cloudflare Pages. On another host, set the same headers in its own way and run the checker.
