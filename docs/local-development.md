# Local Development

Everything you need to run, test and deploy the eBajra storefront.

---

## The thing to understand before anything else

**There is no offline mode. There is no local server. You cannot run this
theme without a Shopify store and an authenticated session.**

This is not a limitation of the tooling — it is what a Shopify theme _is_.
Every `.liquid` file in this repository is a template that **Shopify's servers
render**. When you open a page, Shopify resolves the request: which market,
which currency, which language, which customer, which inventory, which
discounts — and _then_ evaluates your Liquid against that context and returns
HTML. None of that can happen on your laptop, because none of that data is on
your laptop.

What `shopify theme dev` actually does:

```
  your browser                 Shopify CLI                    Shopify
  ────────────                 ───────────                    ───────
  http://127.0.0.1:9292  ──▶   local proxy      ──────────▶   your store
                                    │                              │
                          watches your working copy,               │
                          uploads changed files to a               │
                          hidden "Development" theme               │
                                    │                              │
       page HTML  ◀──────────────────────────────────────────  rendered
                                                                by Liquid
```

The CLI creates (or reuses) an unpublished **Development theme** on your store,
syncs your working tree into it, and proxies `127.0.0.1:9292` to it. Your
browser talks to your machine; your machine talks to Shopify; **Shopify renders
the page.** Editing a file uploads it and reloads the browser — that is the
whole of the "local" development experience.

Consequences you should internalise now, because they explain most confusion
later:

- **You need a store, and you need to authenticate.** There is no way around
  this. See [Prerequisites](#prerequisites).
- **The data is real.** Real products, real inventory, real prices, real
  customers. On a Partners development store it is real _fake_ data, which is
  what you want.
- **Network latency is in the loop.** Every page load is a round trip to
  Shopify. This is why `playwright.config.ts:40-41` sets a 60-second test
  timeout — it is budgeting for the network, not for slow code.
- **Development themes are ephemeral.** Shopify hides them from the theme list
  after roughly a week of inactivity. They are scratch space, not a deployment.

---

## Prerequisites

| Requirement     | Version / detail             | Where it is pinned  |
| --------------- | ---------------------------- | ------------------- |
| Node.js         | **>= 20.10.0**               | `package.json:8-10` |
| npm             | Ships with Node              | —                   |
| Git             | Any recent version           | —                   |
| A Shopify store | See below                    | —                   |
| Store access    | Theme permissions, see below | —                   |

Check Node:

```bash
node --version    # must be >= 20.10.0
```

If it is older, install a current LTS. `engines` is declarative — npm will warn
but not necessarily stop you, and the CLI genuinely requires it.

**You do not need to install the Shopify CLI globally.** It is a dev dependency
(`@shopify/cli@^3.86.0`, `package.json:31`) and `npm install` puts it in
`node_modules/.bin`. Every `npm run` script resolves it from there. If you also
have a global `shopify` on your PATH, be aware that typing `shopify …` directly
in a terminal may reach a _different version_ than `npm run dev` does. Prefer
`npx shopify …` for one-off commands so you get the pinned version.

### Getting a store

**If eBajra has a store already:** ask for a staff account with the **Themes**
permission (Admin → Settings → Users → the user → Permissions → Online Store →
Themes). Without it, `shopify theme dev` authenticates fine and then fails when
it tries to create the development theme.

**If you do not have one, or want a sandbox:** create a free Shopify Partners
account, then a **development store**. Development stores are free,
unlimited, never expire, and cannot process real orders — exactly right for
theme work. Seed it with a handful of products, at least one with multiple
variants and at least one on sale, or half the theme will render its empty
states and you will not see the code you are working on.

> **Strong recommendation:** do your day-to-day work against a development
> store, not the production store. `shopify theme dev` writes to the store on
> every keystroke-triggered save. Nothing it writes is customer-visible — it
> targets an unpublished theme — but a mistyped `shopify theme push --live`
> against a store you have open in another tab is a bad ten minutes. Distance
> is cheap insurance.

---

## Setup

### 1. Clone and install

```bash
git clone <repo-url>
cd ebajra
npm install
```

This installs the pinned CLI, Prettier with the Liquid plugin, and Playwright.

### 2. Install Playwright browsers (once per machine)

```bash
npx playwright install
```

`npm install` fetches the `@playwright/test` package but **not** the browser
binaries. Skipping this produces `Executable doesn't exist at …` on your first
test run.

### 3. Authenticate with Shopify

Authentication happens through the CLI, in a browser, once:

```bash
npx shopify auth login
```

A browser window opens, you sign in to Shopify, the CLI stores a session in
your user profile (**not** in this repo — `.shopify` is gitignored,
`.gitignore:10`).

If you skip this, the first `npm run dev` will trigger the same flow
automatically. Doing it deliberately is nicer, and it is why
`playwright.config.ts:23-25` deliberately refuses to auto-start the dev server:

> We deliberately do NOT use Playwright's `webServer` option to auto-start
> `shopify theme dev`: that command may require interactive authentication on
> first run, which would hang CI. Starting it is an explicit, human step.

To confirm, or to see which account you are on:

```bash
npx shopify auth logout    # then log in again if you are on the wrong account
```

### 4. Point at your store

Set `SHOPIFY_FLAG_STORE` so you do not have to pass `--store` on every command.
**This repository is developed on Windows**, so both shells are given.

**PowerShell** (Windows default):

```powershell
# Current session only
$env:SHOPIFY_FLAG_STORE = "your-store.myshopify.com"

# Persist for your user account (new terminals pick it up; restart the terminal)
[Environment]::SetEnvironmentVariable('SHOPIFY_FLAG_STORE', 'your-store.myshopify.com', 'User')
```

**bash / zsh** (macOS, Linux, Git Bash, WSL):

```bash
# Current session only
export SHOPIFY_FLAG_STORE=your-store.myshopify.com

# Persist
echo 'export SHOPIFY_FLAG_STORE=your-store.myshopify.com' >> ~/.bashrc   # or ~/.zshrc
```

**One-shot, without setting anything** — note that bash's inline `VAR=x cmd`
prefix **does not exist in PowerShell**:

```bash
# bash / zsh
SHOPIFY_FLAG_STORE=your-store.myshopify.com npm run dev
```

```powershell
# PowerShell — set, then run
$env:SHOPIFY_FLAG_STORE = "your-store.myshopify.com"; npm run dev
```

Or skip the variable entirely and pass the flag:

```bash
npx shopify theme dev --store your-store.myshopify.com
```

Use the `.myshopify.com` domain, not a custom domain. It is the store's
permanent identifier.

### 5. Start the dev server

```bash
npm run dev
```

The CLI syncs your files, creates the development theme, and prints three
URLs. **They are not interchangeable** and knowing which is which saves real
confusion:

| URL                                                      | What it is                                                                                           | Use it for                                                                                                        |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `http://127.0.0.1:9292`                                  | **Local preview.** Proxied through your machine. Reflects your working tree, live-reloading on save. | Everything. This is your dev URL.                                                                                 |
| `https://<store>.myshopify.com/?preview_theme_id=<id>`   | **Share link.** Points at the development theme on Shopify directly, bypassing your machine.         | Showing work to someone who is not running the CLI. Does **not** live-reload; reflects only what has been synced. |
| `https://<store>.myshopify.com/admin/themes/<id>/editor` | **Theme editor.** The merchant-facing customiser, opened on the development theme.                   | Verifying section schema, checking that settings render, seeing what a merchant sees.                             |

The third one matters more than it first appears. Section `{% schema %}` blocks
define the merchant's controls, and the only way to know your schema is correct
is to open the editor and use it. `main-cart-items.liquid:471-507` is a
worked example — colour scheme plus two padding ranges.

**Password-protected stores:** development stores are password-protected by
default. The CLI generally handles this, but if `127.0.0.1:9292` shows the
password page, get the storefront password from Admin → Online Store →
Preferences and enter it once; the session persists.

---

## The command table

Every script in `package.json:11-28`.

### Development

| Command            | Runs                                         | When                                                                                                                                                                                                                                                 |
| ------------------ | -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run dev`      | `shopify theme dev`                          | The default. Starts the proxy on `127.0.0.1:9292` with live reload.                                                                                                                                                                                  |
| `npm run dev:hot`  | `shopify theme dev --live-reload hot-reload` | CSS and section changes are patched **in place** without a full page reload. Excellent for styling — you keep drawer/modal state while iterating. Occasionally desynchronises on structural changes; reload manually when the page looks impossible. |
| `npm run dev:open` | `shopify theme dev --open`                   | Same as `dev`, but opens the browser for you.                                                                                                                                                                                                        |

### Linting and conformance

There are **two gates, and they answer different questions.** The split is
stated in `follow-audit.mjs:5-6`:

> `lint:green` answers "is this code well-formed?".
> This script answers "does this code follow the rules we committed to?".

| Command                | Runs                       | Answers                                            |
| ---------------------- | -------------------------- | -------------------------------------------------- |
| `npm run lint:green`   | `scripts/lint-green.mjs`   | _Is this code well-formed?_                        |
| `npm run follow:audit` | `scripts/follow-audit.mjs` | _Does this code follow the rules we committed to?_ |
| `npm run verify`       | Both, in that order        | **Run this before every commit.**                  |

| Command                         | Runs                                                     | When                                                                                                                                                                                     |
| ------------------------------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run lint:liquid`           | `shopify theme check`                                    | Theme Check alone, at its default fail level of `error`. Catches undefined Liquid objects, deprecated filters, missing translation keys, invalid schema JSON, and Liquid that would 500. |
| `npm run lint:format`           | `prettier --check "**/*.{liquid,css,js,mjs,ts,json,md}"` | Formatting check only. Note `mjs` and `ts` — the build scripts and the Playwright suite are formatted too.                                                                               |
| `npm run lint:fix`              | `prettier --write` over the same glob                    | **Fixes** formatting. Run this when `lint:format` fails; do not hand-format.                                                                                                             |
| `npm run lint:green:rebaseline` | `lint-green.mjs --update-baseline`                       | Re-records the upstream Theme Check warning count. Deliberate act, not a routine one — see the ratchet below.                                                                            |
| `npm run follow:audit:json`     | `follow-audit.mjs --json`                                | Machine-readable findings, for CI or scripting.                                                                                                                                          |

#### What `lint:green` actually enforces

`lint:green` is `node scripts/lint-green.mjs` (`package.json:18`), not a pair of
CLI invocations. It runs Prettier `--check` over
`**/*.{liquid,css,js,mjs,ts,json,md}` (`lint-green.mjs:95-97`), then
`shopify theme check --output json` (`lint-green.mjs:108`), parses the JSON
itself, and applies a **three-tier severity policy**:

| Finding                                | Result                                                                                                                                                           |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Error**, anywhere                    | Fails. An error means Liquid that can break the storefront.                                                                                                      |
| **Warning** in an eBajra-authored file | Fails. Zero tolerance. "Ours" means an `ebajra-*` basename, or any path under `scripts/` or `tests/` (`isOurs`, `lint-green.mjs:53-56`).                         |
| **Warning** in an upstream Dawn file   | Reported, and **ratcheted** against `.theme-check-baseline.json`: the count may fall, never rise (`lint-green.mjs:151-193`).                                     |
| **Suggestion**, anywhere               | Not examined at all. The classification loop (`lint-green.mjs:132-137`) branches only on `error` and `warning`; suggestions fall through both and are discarded. |

There is no `--fail-level` anywhere in this repository. Do not assume a green
run means "no findings of any severity" — it means no findings of the
severities above.

**The ratchet is the part that will surprise you.** Stock Dawn ships with a
handful of Theme Check warnings, and we do not fix them. `lint-green.mjs:10-12`:

> We deliberately do NOT fix them: every upstream file we touch for cosmetic
> reasons is a merge conflict we inherit forever, paid on every future upgrade,
> in exchange for nothing.

The gate is therefore scoped rather than loosened — `lint-green.mjs:14` is
blunt about the alternative: `But "just allow warnings" is how a codebase rots.`

`.theme-check-baseline.json` records the count and the check names that
produced it. When a `git pull upstream main` brings new warnings in upstream
files, `lint:green` fails with:

```
✖ Upstream warnings rose: N → M
```

That is working as intended: someone has to look. Read the new warnings first.
If they are genuinely upstream cosmetics, re-baseline **deliberately**:

```bash
npm run lint:green:rebaseline
```

Do not hand-edit or delete `.theme-check-baseline.json`. Rewriting it by hand
loses the check list and defeats the point of the ratchet, which is that the
number only moves when a human decided it should.

**If a Theme Check rule is genuinely wrong for this theme**, disable it in
`.theme-check.yml` **with a comment explaining why** — never silence it inline
to get to green. Two rules are currently disabled there, `MatchingTranslations`
and `TemplateLength`; neither carries that comment, so the convention starts
with the next entry rather than being visible in the file.

#### `follow:audit`

It also supports a flag not exposed as an npm script:

```bash
node scripts/follow-audit.mjs --tier=1    # architecture rules only (SHOPIFY-00x)
```

Tier 1 rules apply to **every** file including upstream Dawn; Tier 2 (tokens,
a11y, responsive, i18n) applies only to `ebajra-*` files and the handful listed
in `OWNED_FILES` (`follow-audit.mjs:21-32`, `:153-156`). See
`docs/backend-contract.md` §9.

> **Heads-up on your first run:** `follow:audit` passes clean on the current
> tree — 0 errors, 0 warnings. There is no backlog of known findings to read
> past, so anything it reports is yours. Fix the code, not the allowlist:
> `ALLOWED_HOSTS` in `scripts/follow-audit.mjs` is the boundary of the system,
> and widening it is an architectural decision that needs the ADR described in
> `docs/backend-contract.md` §8, step 7 — not a way to clear a red build.

### Build

| Command                      | Runs                       | When                                                                                                                                                |
| ---------------------------- | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run build:vendor`       | `scripts/build-vendor.mjs` | After editing `scripts/vendor-entry.js` or bumping `motion` / `lenis`. Rewrites `assets/vendor-motion-lenis.min.js`, which you then commit.         |
| `npm run build:vendor:check` | `build-vendor.mjs --check` | Fails if the committed bundle does not match a fresh build. Not part of `verify` — see [Working on the motion layer](#working-on-the-motion-layer). |

### Testing

| Command                   | Runs                     | When                                                                                                              |
| ------------------------- | ------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| `npm run test:e2e`        | `playwright test`        | The full matrix, headless.                                                                                        |
| `npm run test:e2e:ui`     | `playwright test --ui`   | Interactive runner — time-travel debugging, DOM snapshots per step, watch mode. **Use this while writing tests.** |
| `npm run test:e2e:report` | `playwright show-report` | Opens the HTML report from the last run.                                                                          |

---

## Running Playwright

### The tag system

Specs live in `tests/e2e/` (`testDir`, `playwright.config.ts:35`) and are
tagged so the suite degrades gracefully when no store is reachable
(`playwright.config.ts:17-21`):

| Tag       | Needs the dev server? | What it covers                                                                                   |
| --------- | --------------------- | ------------------------------------------------------------------------------------------------ |
| `@static` | **No**                | Asset, CSS and contract checks that read the working tree. Always runs.                          |
| `@live`   | **Yes**               | Anything that loads a real storefront page. Skipped automatically when the proxy is unreachable. |

So the full sequence for `@live` coverage is:

```bash
# Terminal 1 — leave this running
npm run dev

# Terminal 2
npm run test:e2e
```

Without terminal 1, `@static` tests pass and `@live` tests skip. That is
working as designed, not a broken run — but it also means **a green suite does
not imply live coverage** unless the dev server was up. Check the skip count.

### Selecting what runs

```bash
npx playwright test --grep @static              # static only, no store needed
npx playwright test --grep @live                # live only
npx playwright test --grep-invert @live         # everything except live

npx playwright test --project=mobile-375        # one viewport
npx playwright test --project=desktop-1280

npx playwright test tests/e2e/commerce.spec.ts  # one file
npx playwright test --headed                    # watch the browser
npx playwright test --debug                     # step through with the inspector
```

The suite is four specs: `commerce.spec.ts`, `design-system.spec.ts`,
`responsive.spec.ts`, `styleguide.spec.ts`, plus `helpers/storefront.ts`.

### The project matrix

Seven projects (`playwright.config.ts:61-120`): one contract lane, plus six
viewports whose **widths are not arbitrary** — they straddle Dawn's two real
CSS breakpoints, which is where responsive bugs actually live.

| Project        | Viewport    | Why                                                                                                                                           |
| -------------- | ----------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `contract`     | none        | Owns `design-system.spec.ts`, which reads the design system off disk. No browser, no storefront — so it runs **once**, not once per viewport. |
| `mobile-375`   | 375 × 667   | iPhone SE 2/3, with the iPhone 13 profile's touch and DPR characteristics                                                                     |
| `mobile-749`   | 749 × 900   | **1px below** the 750px breakpoint — widest mobile layout                                                                                     |
| `tablet-750`   | 750 × 1024  | **Exactly at** 750px — narrowest tablet layout                                                                                                |
| `tablet-989`   | 989 × 1024  | **1px below** the 990px breakpoint                                                                                                            |
| `desktop-1280` | 1280 × 900  | Common desktop                                                                                                                                |
| `desktop-1920` | 1920 × 1080 | Large desktop                                                                                                                                 |

The six viewport projects share `VIEWPORT_LANE` (`playwright.config.ts:31-32`),
which `testIgnore`s `design-system.spec.ts` so the contract lane owns it
outright. The split is by **file**, not by `--grep`: a project-level `grep`
overrides the command line's, so `--grep @live` would otherwise still drag the
static file into all six viewports.

The 749/750 and 989/990 pairs exist to catch off-by-one media queries — a rule
written `min-width: 749px` instead of `750px` fires one pixel early and
overlaps the mobile query. Upstream Dawn has exactly this bug in two places
(`base.css:3091`, `component-slider.css:20`), documented at
`follow-audit.mjs:125-130`.

### Pointing tests at something other than localhost

```bash
# bash / zsh
EBAJRA_BASE_URL=https://your-store.myshopify.com npx playwright test

# PowerShell
$env:EBAJRA_BASE_URL = "https://your-store.myshopify.com"; npx playwright test
```

Default is `http://127.0.0.1:9292` (`playwright.config.ts:28`). Useful for
running the suite against a pushed unpublished theme before publishing.

### Artefacts

On failure Playwright retains a trace, a screenshot and a video
(`playwright.config.ts:52-54`) in `./test-results`. Open a trace with:

```bash
npx playwright show-trace test-results/<path>/trace.zip
```

The trace is a full DOM + network recording of the failing run. For a storefront
where the HTML came from Shopify, it is usually faster than reproducing by hand.

---

## Working on the motion layer

This is the only part of the theme with a build step, so it is the only part
where the file you edit is not the file Shopify serves.

| File                                | What it is                                                                                      |
| ----------------------------------- | ----------------------------------------------------------------------------------------------- |
| `assets/ebajra-motion.js`           | The entire runtime. Reads `data-ebajra-*` attributes; there is no per-section JavaScript.       |
| `assets/ebajra-motion.css`          | Hidden-state and reveal rules, every one of them gated on `html.ebajra-motion`.                 |
| `layout/theme.liquid:69-78`         | Inline bootstrap: adds `html.ebajra-motion`, and the 2500 ms watchdog that takes it away again. |
| `scripts/vendor-entry.js`           | The bundle's source — which library exports get shipped.                                        |
| `scripts/build-vendor.mjs`          | The esbuild build.                                                                              |
| `assets/vendor-motion-lenis.min.js` | **Generated.** Motion One + Lenis, tree-shaken. Never edit it by hand.                          |

### Why there is a build step at all

A Shopify theme has no bundler. `assets/` is a flat directory of files served
from Shopify's CDN, and both libraries ship as ESM with deep relative imports,
so neither can be dropped in as-is (`scripts/vendor-entry.js:4-6`). Nor can
they be loaded from a public CDN: that is an uncontrolled runtime dependency on
a page that handles carts, and `follow:audit` rule SHOPIFY-001 fails the build
on any non-Shopify host, by design (`build-vendor.mjs:9-13`). So they are
vendored.

The libraries are **Motion One** (`motion`) and **Lenis**. Motion One is the
same animation engine and the same author as Framer Motion, without the React
dependency — which is the whole reason it is here. Framer Motion is a React
library; this is server-rendered Liquid with no React runtime, and pulling in
React solely to animate markup Shopify has already rendered would cost more
than the animation is worth on a storefront where payload is a conversion
metric.

`scripts/vendor-entry.js` imports only `animate`, `inView`, `scroll` and
`stagger` from Motion, plus `Lenis`, and attaches them to a single global:

```js
globalThis.EbajraVendor = { animate, inView, scroll, stagger, Lenis }; // vendor-entry.js:25
```

One global and a plain `<script defer>` is the simplest thing that works in
Liquid and needs no module or CORS handling. esbuild tree-shakes everything
else, which is why the bundle is a fraction of the two prebuilt distributions —
`npm run build:vendor` prints the comparison every time it runs, so the cost of
adding an import stays visible.

### The output is committed

`shopify theme push` uploads the contents of `assets/`. It does not run npm. If
`assets/vendor-motion-lenis.min.js` is not in the repository, the deployed
theme has no animation layer at all (`build-vendor.mjs:15-18`). The file is
deliberately not gitignored — check it in alongside the change that produced
it.

Two consequences of it being generated rather than authored:

- `assets/*.min.js` is listed in `.prettierignore`, so Prettier leaves it
  alone and `lint:green` will not fail on minified output.
- It is not named `ebajra-*`, so `follow:audit`'s Tier 2 craft rules skip it.
  Auditing minified vendor code against our token scale would produce noise and
  nothing else.

### Adding a Motion export

```bash
# 1. edit scripts/vendor-entry.js — add the import and the EbajraVendor key
# 2. rebuild
npm run build:vendor
# 3. commit BOTH files
git add scripts/vendor-entry.js assets/vendor-motion-lenis.min.js
```

Do not reach for Motion's full UMD build to skip step 2. The tree-shaken
bundle exists precisely to avoid shipping the parts of the library this theme
does not use.

### The staleness check

```bash
npm run build:vendor:check
```

This rebuilds in memory and compares against the file on disk, exiting 1 with
`✖ assets/vendor-motion-lenis.min.js is stale.` when they differ
(`build-vendor.mjs:64-76`).

**It is not part of `npm run verify` and not in CI.** A stale bundle therefore
fails silently: the source says one thing, the deployed theme does another, and
nothing turns red. Run it before pushing whenever you have touched
`scripts/vendor-entry.js` or the `motion` / `lenis` versions in
`package.json:33-34`.

### The safety mechanism, which is the thing not to break

An entrance animation has to start with its target invisible. That is a
dangerous thing to write into a stylesheet, because a stylesheet cannot know
whether the JavaScript that was supposed to reveal the element ever ran. Get it
wrong and a JS failure does not degrade to "no animation" — it degrades to a
storefront that hides its own products.

So the hidden state is gated twice:

1. Every hidden rule in `assets/ebajra-motion.css` sits under
   `html.ebajra-motion`, a class **only JavaScript can add**
   (`theme.liquid:73`). CSS alone can never hide content.
2. The same inline script sets a 2500 ms timer that strips the class again
   unless `window.__ebajraMotionReady` has been set (`theme.liquid:74-76`). If
   the motion script 404s, is blocked by an extension, or throws on an old
   engine, the page reveals itself.

`assets/ebajra-motion.js` also removes the class immediately when
`window.EbajraVendor` is missing, rather than waiting for the watchdog.

**If you add a reveal style, the hidden rule must sit under
`html.ebajra-motion`.** A bare `[data-ebajra-reveal] { opacity: 0 }` is a
permanently blank section waiting for one bad deploy.

Under `prefers-reduced-motion: reduce` the class is never added in the first
place (`theme.liquid:71`), so those visitors do no work and have nothing to
undo. The runtime rechecks the query live rather than sampling it once, because
the OS setting can change while the page is open.

### The markup API

There is no per-section JavaScript. Everything is attributes
(`ebajra-motion.js:9-26`):

```html
<div data-ebajra-reveal="up">…</div>
<div data-ebajra-reveal="left" data-ebajra-reveal-delay="0.1">…</div>

<ul data-ebajra-stagger="0.08">
  <li data-ebajra-reveal="up">…</li>
</ul>

<div data-lenis-prevent>…</div>
```

Directions are `fade | up | down | left | right | scale`.
`data-ebajra-reveal-delay`, `-duration` and `data-ebajra-stagger` are in
**seconds** (Motion's unit), not milliseconds; `-once="false"` re-animates when
the element is scrolled away and back. `data-lenis-prevent` opts a subtree out
of smooth scrolling — use it on modals, maps and scrollable code blocks.

`left` and `right` are mirrored under `html[dir='rtl']`
(`ebajra-motion.css:54-60`), so they mean "leading" and "trailing", not
literal screen sides. Shopify serves the store's locales; an unmirrored
slide-in reads backwards in Arabic or Hebrew.

### Debugging it

- **A section stays invisible in the Theme Editor.** The editor replaces a
  section's DOM wholesale on edit. The runtime listens for
  `shopify:section:load` and rescans, and a `MutationObserver` covers Section
  Rendering API swaps (cart drawer, facets, pagination) which fire no section
  events. If you see this, the new nodes were added somewhere neither path
  observes.
- **Anchor links appear to do nothing.** Lenis owns scroll position, so the
  browser's native jump is overridden; the runtime intercepts `a[href^="#"]`
  and scrolls with Lenis instead. It also moves focus to the target, which is
  what makes the skip link work — do not "simplify" that away.
- **Smooth scroll is off on your phone and that is correct.** Lenis is disabled
  on touch. Native momentum scrolling is hardware-accelerated, interruptible,
  and cheaper on battery; replacing it with a rAF loop makes mid-range devices
  feel worse.

### Merchant controls

Three settings live in the Theme Editor under **eBajra brand**, declared in
`config/settings_schema.json:273-307`: `ebajra_smooth_scroll`,
`ebajra_scroll_reveal` and `ebajra_motion_intensity`
(`subtle` / `standard` / `expressive`).

Intensity is resolved **in Liquid**, not in JavaScript:
`snippets/ebajra-tokens.liquid:440-459` maps it onto
`--ebajra-reveal-distance`, `--ebajra-reveal-duration` and
`--ebajra-reveal-scale`. That is the pattern to follow for anything else you
wire up here — Liquid reads `settings.*` on Shopify's servers and hands the
result to CSS or to a data attribute. Never fetch theme settings from the
client.

---

## Common failures and what actually causes them

### "You are not authenticated" / a browser opens unexpectedly

Your CLI session expired or you never had one.

```bash
npx shopify auth logout
npx shopify auth login
```

If the browser flow completes but the CLI still complains, you likely signed in
with a Shopify account that has no access to that store. Sign in with the
account that was granted Themes permission.

### "Store not found" / the CLI prompts for a store on every run

`SHOPIFY_FLAG_STORE` is unset, misspelled, or set in a different shell than the
one you are running in.

```powershell
# PowerShell — verify
$env:SHOPIFY_FLAG_STORE
```

```bash
# bash
echo $SHOPIFY_FLAG_STORE
```

Common causes: you set it with `[Environment]::SetEnvironmentVariable(…,'User')`
but did not restart the terminal (persisted variables are read at process
start); or you set it in PowerShell and are now running in Git Bash, which has
its own environment. Use the full `.myshopify.com` domain, not a custom domain.

### You are editing files and nothing happens — wrong store

Check which store the CLI printed at startup. If you have several development
stores it is easy to have `SHOPIFY_FLAG_STORE` pointing at the one you set up
last month while looking at a preview URL from a different one. The share URL
in the browser address bar contains the store domain — compare it to the CLI
output.

### Port 9292 is already in use

Usually a `shopify theme dev` you forgot about.

**PowerShell:**

```powershell
Get-NetTCPConnection -LocalPort 9292 -ErrorAction SilentlyContinue |
  Select-Object -ExpandProperty OwningProcess |
  ForEach-Object { Get-Process -Id $_ }
# then, if it is a stale CLI process:
Stop-Process -Id <pid>
```

**bash:**

```bash
lsof -i :9292        # macOS / Linux
kill <pid>
```

Or just use a different port:

```bash
npx shopify theme dev --port 9293
```

If you do, tests need to know:

```bash
EBAJRA_BASE_URL=http://127.0.0.1:9293 npx playwright test
```

### Theme Check failures

`npm run lint:liquid` is bare `shopify theme check`, so it fails only on
**errors**. The gate that adds the warning policy is `npm run lint:green` —
`lint:liquid` passing does not mean your files are clean. Either way, read the
finding: it is almost always real.

The frequent ones:

| Finding                          | Cause                                                                                                                                                                                   |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `UndefinedObject`                | Referencing a Liquid variable that does not exist in this template's scope. Snippets do **not** inherit the caller's locals unless you pass them: `{% render 'x', product: product %}`. |
| `MissingTemplate`                | `{% render 'name' %}` where `snippets/name.liquid` does not exist. Check the spelling and that the file is in `snippets/`, not `sections/`.                                             |
| `TranslationKeyExists`           | `{{ 'some.key'                                                                                                                                                                          | t }}`with no matching entry in`locales/en.default.json`. |
| `ValidSchema`                    | The `{% schema %}` JSON is malformed. A trailing comma is the usual culprit; the error message points at the character offset.                                                          |
| `UnusedAssign` / `UnusedSnippet` | Dead code. Delete it.                                                                                                                                                                   |

`MatchingTranslations` and `TemplateLength` are disabled in `.theme-check.yml`.
If you need to disable another, add it there **with a comment explaining why**.
Inline `{% # theme-check-disable %}` is used sparingly and only for genuinely
unavoidable cases — see `main-cart-items.liquid:272` and `:280`, where a
`{{ cart | item_count_for_variant: … }}` inside an attribute list trips a rule
that does not understand the construct.

### Prettier failures

```bash
npm run lint:fix
```

Do not hand-format to satisfy it. The Liquid formatting rules come from
`@shopify/prettier-plugin-liquid` and are not always what you would write by
hand; let the tool own it.

### Changes are not appearing in the browser

Work through these in order:

1. **Look at the CLI output.** It logs every file it syncs. If your file is not
   listed, it was not uploaded — check you saved it, and that it is in a synced
   directory (`assets`, `sections`, `snippets`, `layout`, `templates`,
   `config`, `locales`, `blocks`).
2. **Hard-reload.** `Ctrl+Shift+R`. Live reload occasionally misses, especially
   under `dev:hot`.
3. **Check you are on `127.0.0.1:9292`,** not the share link. The share link
   points at Shopify directly and does not live-reload.
4. **CDN vs local asset resolution — the subtle one.** In production,
   `{{ 'foo.css' | asset_url }}` resolves to a long-lived, hash-versioned
   `cdn.shopify.com` URL. Under `shopify theme dev` the CLI rewrites asset URLs
   to serve your local copy. When those two paths disagree, you see a stale
   file. Symptoms:
   - CSS changes appear in the Network tab but not on the page → a **second**
     stylesheet is winning on specificity or load order. Check
     `layout/theme.liquid` — `ebajra-primitives.css` is loaded _after_
     `base.css` (`theme.liquid:325-330`) precisely so our layer wins ties.
     Something loaded later still beats it.
   - The asset 404s → the file does not exist in `assets/`. Liquid does not
     error on a missing asset; `asset_url` happily emits a URL for a file that
     is not there, and you get a silent 404 in the console.
   - A change to a `{% style %}` block in Liquid does not appear → it is
     inlined into the page, so it needs a **full reload**, not a CSS patch.
     `dev:hot` can miss this.
5. **JSON template or settings change.** `templates/*.json` and
   `config/settings_data.json` are theme _data_, not code. If you edited them
   locally while the Theme Editor also had them open, the editor's copy may
   have overwritten yours. See [Pulling merchant
   changes](#pulling-merchant-changes).

### "Why does my CSS variable not work?"

**This is the single most common styling bug in this theme, and it is not a
typo — it is a convention you have to know.**

Dawn stores colours as **raw `R,G,B` triplets**, not as complete colour values:

```css
--color-foreground: 18, 18, 18; /* not #121212, not rgb(18,18,18) */
```

So this is broken:

```css
color: var(--ebajra-text); /* ✗ computes to: color: 18,18,18; */
```

`color: 18,18,18` is not a valid colour. The declaration is **dropped silently**
— no console error, no warning, nothing in DevTools except that your rule is
not there. The element inherits its parent's colour, which is frequently _close
enough to look almost right_, which is why this can survive review.

Correct:

```css
color: rgb(var(--ebajra-text)); /* ✓ */
color: rgba(var(--ebajra-text), var(--ebajra-alpha-muted)); /* ✓ with alpha */
border: var(--ebajra-border-w) solid rgba(var(--ebajra-text), var(--ebajra-alpha-border));
```

**How to diagnose it in three seconds:** open DevTools, select the element,
find your rule in the Styles pane. If the property is struck through or simply
absent while the rest of the block applied, you forgot the `rgb()` wrapper.

Two related traps worth knowing before you spend an afternoon on them:

- **Colour tokens must be declared per colour scheme, not once on `:root`.**
  A custom property's `var()` references are substituted at computed-value time
  **on the element where the property is declared**; descendants inherit the
  already-substituted result. So `:root { --ebajra-text: var(--color-foreground); }`
  freezes against the root scheme, and a section wrapped in `.color-scheme-3`
  silently keeps the wrong colour. `snippets/ebajra-tokens.liquid` re-declares
  colour aliases inside every `.color-<id>` block for exactly this reason —
  `{%- for scheme in settings.color_schemes -%}` at `:98`. **If you add a
  colour token, it goes in that loop.** You do not have to remember: audit rule
  TOKEN-003 (`follow-audit.mjs:538-632`) tracks which tokens resolve to a
  colour, propagates that taint to a fixed point, and errors on any of them
  declared outside the loop. Only the numeric inputs — border widths, focus-ring
  width and offset — stay on `:root`.
- **`1rem = 10px`, not 16px.** Dawn sets `html { font-size: 62.5% }`. Every rem
  value in this theme is ten times its pixel value. This is why the spacing
  scale is base-10 half-steps rather than the familiar 8-point scale — see
  `follow-audit.mjs:134-146` for the measured distribution.

Full details: `docs/ui-discipline.md` and `snippets/ebajra-tokens.liquid`.

### The dev theme has drifted / something is inexplicably wrong

Nuclear option: delete the development theme and let the CLI recreate it.

```bash
npx shopify theme list          # find the "Development" theme's id
npx shopify theme delete --theme <id>
npm run dev                     # recreates from your working tree
```

This is safe. Development themes are scratch space by definition.

---

## Deploying

### The mental model

A Shopify store holds **many themes**; exactly **one is published**. That one is
what customers see. Everything else is invisible to the public and reachable
only by preview link.

| Theme kind           | Customer-visible?                 | Created by                                      |
| -------------------- | --------------------------------- | ----------------------------------------------- |
| **Development**      | No                                | `shopify theme dev`, automatically. Ephemeral.  |
| **Unpublished**      | No                                | `shopify theme push --unpublished`. Persistent. |
| **Live / published** | **YES — this is your storefront** | `shopify theme publish`, or `push --live`       |

### Before you push, always

```bash
npm run verify        # lint:green && follow:audit
npm run test:e2e      # with the dev server running, for @live coverage
```

`verify` is `lint:green && follow:audit` (`package.json:27`). It exits non-zero
on:

- any Prettier formatting violation,
- any Theme Check **error**, in any file,
- any Theme Check **warning** in an eBajra-authored file,
- upstream Dawn warnings exceeding `.theme-check-baseline.json`,
- any `follow:audit` finding of severity `error`.

It does **not** gate Theme Check suggestions, upstream warnings still under the
baseline, `follow:audit` warnings, or the freshness of the vendor bundle. If
you touched `scripts/vendor-entry.js`, run `npm run build:vendor:check` too.
Do not push red.

### The safe path (this is the normal path)

```bash
# 1. Push to a NEW unpublished theme
npx shopify theme push --unpublished --theme "eBajra — <branch or ticket>"
```

The CLI prints a preview URL and an editor URL for the new theme. Nobody else
is affected — it is not published.

```bash
# 2. Review it properly
#    - click through the real storefront on the preview URL
#    - open the theme editor and exercise the section settings
#    - optionally run the suite against it:
```

```bash
# bash
EBAJRA_BASE_URL="https://your-store.myshopify.com/?preview_theme_id=<id>" npx playwright test
```

```powershell
# PowerShell
$env:EBAJRA_BASE_URL = "https://your-store.myshopify.com/?preview_theme_id=<id>"; npx playwright test
```

```bash
# 3. When you are satisfied, promote it
npx shopify theme list          # confirm the id
npx shopify theme publish --theme <id>
```

Publishing swaps which theme is live. The previous live theme is **not
deleted** — it stays in the list as an unpublished theme, which is your rollback:

```bash
npx shopify theme publish --theme <previous-theme-id>
```

Rollback is a single command and takes effect immediately. This is the main
reason to publish an already-reviewed unpublished theme rather than pushing
straight to live.

### ⚠️ Pushing directly to the live theme

```bash
npx shopify theme push --live       # ← affects real customers, immediately
```

**Read this before you type it.**

- It overwrites the **published** theme. There is no staging step, no
  confirmation beyond the CLI's own prompt, and no gradual rollout.
- It takes effect **immediately** for **every customer currently on the site**,
  including anyone mid-checkout.
- There is **no undo**. The command does not snapshot the previous state.
  Rolling back means republishing a _different_ theme — which only helps if one
  exists. If you pushed over the live theme, the version you overwrote is gone.
- A broken Liquid tag does not degrade gracefully. It renders a Shopify error
  page. On the product template, that is your catalogue offline.
- It uploads **your whole working tree**, including files you did not mean to
  push and any uncommitted experiment.

If you must:

1. `npx shopify theme list` — note the current live theme's id.
2. **Duplicate the live theme first**, from Admin → Online Store → Themes →
   ⋯ → Duplicate. That duplicate is now your only rollback.
3. `git status` — confirm the working tree is exactly what you intend.
4. `npm run verify` — green.
5. Then push.

For anything that is not a one-line emergency fix, use the safe path.

### Useful push flags

| Flag                 | Effect                                                   |
| -------------------- | -------------------------------------------------------- |
| `--theme <id\|name>` | Target a specific existing theme                         |
| `--unpublished`      | Create a new unpublished theme                           |
| `--live`             | Target the published theme (**see above**)               |
| `--only <pattern>`   | Push only matching files, e.g. `--only assets/*.css`     |
| `--ignore <pattern>` | Exclude files, e.g. `--ignore config/settings_data.json` |
| `--json`             | Machine-readable output                                  |

### Pulling merchant changes

**This is the part that surprises people.** `config/settings_data.json` and
`templates/*.json` are not source code you own — they are **data the merchant
edits in the Theme Editor**. Every colour scheme choice, every section reorder,
every block setting lives there.

`shopify theme push` **overwrites those files** with your local copy. If the
merchant reorganised the homepage this morning and you push a copy from last
week, their work is gone.

So, before pushing to a store the merchant actively customises:

```bash
npx shopify theme pull --theme <live-theme-id>
git diff                    # review what the merchant changed
git add config templates
git commit -m "Sync merchant theme settings from live"
```

Or exclude the data files from the push entirely:

```bash
npx shopify theme push --live --ignore config/settings_data.json --ignore "templates/*.json"
```

Decide deliberately which one you want. Silently clobbering a merchant's
customisations is a bad way to find out this section exists.

---

## Continuous integration

`.github/workflows/ci.yml` runs on every push:

| Job           | Action                            | What it does                                            |
| ------------- | --------------------------------- | ------------------------------------------------------- |
| `lhci`        | `shopify/lighthouse-ci-action@v1` | Lighthouse audits on home, product and collection pages |
| `theme-check` | `shopify/theme-check-action@v2`   | Theme Check across the theme                            |

Only `lhci` needs configuration. It consumes five repository secrets —
`SHOP_STORE_OS2`, `SHOP_PASSWORD_OS2`, `SHOP_ACCESS_TOKEN`,
`LHCI_GITHUB_TOKEN`, `SHOP_PULL_THEME` — and does nothing useful without them.
`theme-check`'s only input is `token: ${{ github.token }}`, which GitHub
provides automatically, so on a fresh fork the Liquid linting half of CI works
immediately with no setup.

**Note:** this workflow is inherited from upstream Dawn and does **not**
currently run `npm run verify` or `npm run build:vendor:check` — so
`follow:audit`, Prettier, the upstream-warning ratchet, the Playwright suite
and the vendor bundle's freshness are **not enforced in CI**. Until that
changes, running `npm run verify` locally before every commit is the only thing
standing between the architecture rules and drift. Adding a job that runs it is
a worthwhile small PR.

---

## Quick reference

```bash
# One-time
npm install
npx playwright install
npx shopify auth login
$env:SHOPIFY_FLAG_STORE = "your-store.myshopify.com"     # PowerShell
export SHOPIFY_FLAG_STORE=your-store.myshopify.com       # bash

# Every day
npm run dev                    # → http://127.0.0.1:9292

# Before every commit
npm run lint:fix               # fix formatting
npm run verify                 # lint:green && follow:audit  ← must be green

# Only if you touched scripts/vendor-entry.js or bumped motion/lenis
npm run build:vendor           # regenerate assets/vendor-motion-lenis.min.js
npm run build:vendor:check     # …or just confirm the committed one is current

# Testing (dev server running in another terminal)
npm run test:e2e
npm run test:e2e:ui            # while writing tests

# Deploying
npx shopify theme push --unpublished --theme "eBajra — <name>"
npx shopify theme list
npx shopify theme publish --theme <id>
```

---

### Related

- `docs/backend-contract.md` — how this storefront talks to Shopify, and why it
  may talk to nothing else
- `docs/ui-discipline.md` — the token layer, the triplet convention, the
  spacing scale, the breakpoints
- `snippets/ebajra-tokens.liquid` — every design token, with the reasoning
- `scripts/follow-audit.mjs` — the architecture-conformance gate
- `scripts/lint-green.mjs` — the formatting and Liquid-correctness gate
- `scripts/build-vendor.mjs` / `scripts/vendor-entry.js` — the vendor bundle
- `assets/ebajra-motion.js` — the motion layer's API and its failure modes
