# CLAUDE.md — eBajra Storefront

Read this before touching anything. It is the contract, not a tour.

---

## 1. What this project is

eBajra is a **Shopify storefront theme**, forked from [Dawn](https://github.com/Shopify/dawn).

- The pages are **server-rendered Liquid**. Shopify's servers execute the templates and return HTML.
- There is **no application server in this repo**. There is no `src/`, no API layer, no database, no ORM. `scripts/` contains local developer tooling only — it never runs in production.
- JavaScript here is **progressive enhancement**: it makes an already-working HTML page nicer. If JS fails, the store still sells.
- The design system is `--ebajra-*` tokens + `.ebajra-*` classes, layered on top of Dawn without forking Dawn's own CSS. See §5.
- Motion is a thin declarative layer over a vendored bundle. See §6.

Most of the tree is upstream Dawn. The eBajra-authored surface is small and is named accordingly (§8): three `assets/ebajra-*` files plus one vendored bundle, seven `snippets/ebajra-*`, one section, `layout/theme.liquid`, and the tooling in `scripts/` and `tests/`. §7 maps it. File counts are deliberately not quoted here — they go stale on every commit.

---

## 2. THE BACKEND CONTRACT

> ### ALL FUNCTIONS AND ALL BACKEND MUST COME FROM SHOPIFY ITSELF.

Absolutely. Not "mostly". Not "except for this one small thing".

### Why

**Shopify owns the transaction of record.** It holds the authoritative cart, the authoritative price, the authoritative inventory count, the authoritative customer, and it is the system that actually charges the card.

The moment you stand up a second system that also believes it knows the price or the cart contents, you have two sources of truth that _will_ drift:

- A discount expires. Your cache says $40; Shopify charges $50.
- Another tab checks out. Your cached cart shows 3 items; Shopify's cart is empty.
- Inventory hits zero. Your page says "In stock"; checkout rejects the order.
- A customer switches to the CAD market. Your hardcoded `/cart/add.js` posts to the primary market root; the cart silently mutates in USD and the total changes at checkout.

Every one of those ends the same way: **the customer is shown one number and charged a different one.** That is not a bug you fix with better cache invalidation. It is a bug you avoid by never creating the second system.

There is also no one to run it. eBajra has no servers, no on-call rotation, and no PCI scope. Introducing a backend introduces all three.

### What IS allowed

| Mechanism                                                                                                                                                                                                                           | Use it for                                                                                                                             |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| **Liquid objects** — `product`, `collection`, `cart`, `customer`, `shop`, `settings`, `routes`, `localization`, `blog`, `article`, `search`                                                                                         | Everything you can render at request time. This is the default answer.                                                                 |
| **Metafields / metaobjects** — `product.metafields.*`, `shop.metafields.*`                                                                                                                                                          | Custom structured data. This is Shopify's database, and you already have it.                                                           |
| **Cart AJAX API** — `routes.cart_add_url`, `cart_change_url`, `cart_update_url`, `cart_url` + `.js`                                                                                                                                 | Mutating and reading the cart without a page load.                                                                                     |
| **Section Rendering API** — `?sections=<id>` on any storefront URL                                                                                                                                                                  | Re-rendering part of the page after a mutation. Shopify renders the Liquid; you swap the HTML.                                         |
| **Shopify `{% form %}` tags** — `'product'`, `'cart'`, `'contact'`, `'customer'`, `'customer_login'`, `'customer_address'`, `'new_comment'`, `'recover_customer_password'`, `'activate_customer_password'`, `'storefront_password'` | Every write a customer performs. The tag emits the correct action URL and CSRF handling for you.                                       |
| **Predictive Search** — `routes.predictive_search_url`                                                                                                                                                                              | Search-as-you-type.                                                                                                                    |
| **Product Recommendations** — `routes.product_recommendations_url`                                                                                                                                                                  | "You may also like".                                                                                                                   |
| **Shopify apps**                                                                                                                                                                                                                    | Anything genuinely needing storage or a scheduled job. The app owns it; the theme reads the result through metafields or an app block. |
| **Customer Events / Web Pixels** (configured in the Shopify admin)                                                                                                                                                                  | Analytics and marketing tags. Not `<script src>` in `theme.liquid`.                                                                    |
| **Shopify Markets, Discounts, Functions, Flow**                                                                                                                                                                                     | Currency, pricing rules, promotions, automation. All of this is platform configuration, not code you write here.                       |
| **Vendored third-party JS** — bundled into `assets/` by `npm run build:vendor`, served by Shopify's CDN                                                                                                                             | A client-side library with no data dependency (see §6). Never a `<script src>` pointing at unpkg/jsdelivr/cdnjs.                       |

### What is NOT allowed

- **A custom API server of any kind.** No Node/Python/Go service, no serverless function, no edge worker, no `api.ebajra.*` host.
- **Any third-party data API in the request path.** No weather, no exchange rates, no recommendation engine, no CRM, no analytics SDK fetched from a foreign host. If a vendor is required, it comes in as a **Shopify app** and its data reaches the theme through metafields.
- **Client-side persistence of commerce state.** Never write cart, price, customer, checkout, inventory, variant, total or discount data to `localStorage` / `sessionStorage` / IndexedDB / a cookie. Browser storage is acceptable _only_ for pure UI preference — "is the filter drawer open", "which tab was last selected" — never for anything the customer will be charged for.
- **Hardcoded Shopify paths.** Never write `'/cart/add.js'`, `'/search/suggest.json'`, `'/account'`. Always `routes.*`, passed into JS from Liquid. Multi-market and multi-language stores serve locale-prefixed URLs (`/en-ca/cart/add.js`); a hardcoded path drops the customer's market context.
- **Reimplementing cart or pricing logic in JS.** Do not sum line items, do not apply a discount, do not compute tax, do not format money by hand. Ask Shopify, render what it returns, use the `money` filters.
- **Fetching to compute something Liquid already knows.** If it is available at render time, render it.

### "If you think you need a backend, you need X instead"

| You want to…                                                    | You do NOT need a server. Use…                                                                         |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Store custom product/page data                                  | **Metafields / metaobjects**                                                                           |
| Add, remove, or change cart items                               | **Cart AJAX API** via `routes.cart_add_url` / `cart_change_url`                                        |
| Refresh the cart drawer, price, or a facet list after an action | **Section Rendering API** (`?sections=…`)                                                              |
| Show live stock                                                 | `variant.available`, `variant.inventory_quantity`, `variant.inventory_policy` in Liquid                |
| Take a contact / newsletter / review submission                 | `{% form 'contact' %}` / `{% form 'customer' %}`                                                       |
| Log a customer in, register, edit an address                    | `{% form 'customer_login' %}`, `{% form 'customer_address' %}`, `routes.account_*`                     |
| Search, or autocomplete a search box                            | `routes.search_url`, `routes.predictive_search_url`                                                    |
| Recommend related products                                      | `routes.product_recommendations_url`                                                                   |
| Convert currency or format a price                              | **Shopify Markets** + `money`, `money_with_currency` filters                                           |
| Apply a promotion or complex pricing rule                       | **Shopify Discounts / Shopify Functions**                                                              |
| Run a scheduled job or hold data Shopify cannot                 | **A Shopify app** that writes back into metafields                                                     |
| Track behaviour / fire a marketing tag                          | **Customer Events (Web Pixels)** in the admin                                                          |
| Persist something across page loads                             | Ask whether it is UI preference (storage is fine) or commerce state (it is not — read it from Shopify) |

If, after all of that, you are still convinced a foreign dependency is required: **stop and write an ADR in `docs/decisions/` first.** It does not land without one. The directory does not exist yet — the first ADR creates it.

### This is mechanically enforced

`scripts/follow-audit.mjs` runs three Tier-1 architecture rules against **every** file in `assets/ sections/ snippets/ layout/ templates/ config/ blocks/` — including upstream Dawn, because the boundary of the system applies to everyone:

| Rule            | Catches                                                                                                                          |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| **SHOPIFY-001** | Any network host in the source that is not on one of the three `ALLOWED_HOSTS` lists (below).                                    |
| **SHOPIFY-002** | Hardcoded `/cart/…`, `/checkout`, `/search/…`, `/account/…` paths used as a request target instead of `routes.*`.                |
| **SHOPIFY-003** | Cart / price / customer / checkout / inventory / variant / total / discount state written to `localStorage` or `sessionStorage`. |

`ALLOWED_HOSTS` has three categories, and the distinction is the rule, not an escape hatch:

| Category      | Hosts                                                                              | Why, and where it is allowed                                                                                                                                                                                                                                                                                                                                            |
| ------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `shopify`     | `shopify.com`, `cdn.shopify.com`, `myshopify.com`, `shop.app`, …                   | First-party infrastructure. This **is** the backend. Allowed anywhere.                                                                                                                                                                                                                                                                                                  |
| `namespaces`  | `www.w3.org`, `schema.org`                                                         | Identifier strings, not URLs — nothing is ever requested from them. Allowed **only** in `xmlns=` / `@context` position.                                                                                                                                                                                                                                                 |
| `mediaEmbeds` | `youtube.com`, `youtu.be`, `youtube-nocookie.com`, `vimeo.com`, `player.vimeo.com` | A merchant-authored embed is **content**, not a backend: it carries no product, price, cart or customer data. Allowed in `src`/`href`/iframe and section-schema `default` position. Still an **error** if a `DATA_FETCH` pattern (`fetch(`, `XMLHttpRequest`, `axios`, dynamic `import(`) appears on the same line — iframing YouTube is fine, fetching from it is not. |

Dawn's `sections/video.liquid` and `sections/collage.liquid` ship these embeds. They are legitimate; the audit is clean on them.

All three Tier-1 rules are **severity `error`**. Any error exits `1`, which fails `npm run follow:audit` and therefore `npm run verify`. Run it before you commit. Do not add exemptions to the allow-lists to get green.

---

## 3. Running it locally

```bash
npm install
```

Point the CLI at a real store, then start the dev proxy:

```powershell
# PowerShell
$env:SHOPIFY_FLAG_STORE = "your-store.myshopify.com"
npm run dev
```

```bash
# bash / zsh
export SHOPIFY_FLAG_STORE=your-store.myshopify.com
npm run dev
```

→ **http://127.0.0.1:9292**

### The thing everyone gets wrong

**A Shopify theme has no standalone local runtime. You cannot run this offline.**

`shopify theme dev` is **a proxy, not a server**. It uploads your working copy to a development theme and forwards requests to Shopify, which renders the Liquid and sends HTML back. `127.0.0.1:9292` is a hole punched through to a real store.

Consequences you need to internalise:

- **A real store is mandatory.** No store, no pages. There is nothing to "npm start" against.
- **You need auth.** First run opens a browser to authenticate. This is why CI does not auto-start it (see the comment in `playwright.config.ts`).
- **Liquid errors surface as Shopify's error page**, not a local stack trace.
- **Latency and rate limits are real** — responses come over the network. Test timeouts are budgeted at 60s for this reason.
- **Theme settings, products, collections and customers come from that store**, not from a fixture file. `config/settings_data.json` is the merchant's saved state, not seed data.

Requires **Node ≥ 20.10.0** (`package.json` → `engines`).

---

## 4. Commands

| Command                           | What it does                                                                                                                        |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `npm run dev`                     | `shopify theme dev` — the proxy on `127.0.0.1:9292`.                                                                                |
| `npm run dev:hot`                 | Same, with hot reload.                                                                                                              |
| `npm run dev:open`                | Same, opens a browser.                                                                                                              |
| `npm run lint:liquid`             | `shopify theme check`, raw. Every finding, unclassified. Diagnostic — not the gate.                                                 |
| `npm run lint:format`             | Prettier `--check` only.                                                                                                            |
| `npm run lint:fix`                | Prettier `--write`. Fixes formatting.                                                                                               |
| `npm run lint:green`              | `scripts/lint-green.mjs` — Prettier `--check` plus Theme Check under the three-tier policy below. **The formatting + Liquid gate.** |
| `npm run lint:green:rebaseline`   | Re-set the upstream ratchet in `.theme-check-baseline.json` after reviewing new upstream Dawn warnings.                             |
| `npm run follow:audit`            | Architecture conformance. Tier-1 SHOPIFY-\* + Tier-2 token/a11y/i18n rules. Exits 1 on any **error**; warnings exit 0.              |
| `npm run follow:audit:json`       | Same, machine-readable. Also `node scripts/follow-audit.mjs --tier=1` for architecture rules only.                                  |
| `npm run build:vendor`            | Rebuild `assets/vendor-motion-lenis.min.js` from `scripts/vendor-entry.js` (esbuild). **Commit the output** (§6).                   |
| `npm run build:vendor:check`      | Fail if that bundle is stale relative to the entry point and installed versions. For CI.                                            |
| `npm run test:e2e`                | Playwright (`tests/e2e`). Requires `npm run dev` running in another terminal.                                                       |
| `npm run test:e2e:ui` / `:report` | Interactive runner / HTML report.                                                                                                   |
| **`npm run verify`**              | **`lint:green` + `follow:audit`. This is the gate. Run it before every commit.**                                                    |

### What `lint:green` actually means

It is **not** "zero findings". `scripts/lint-green.mjs` parses `shopify theme check --output json` and classifies every offence three ways:

| Class                                 | Policy                                                                                  |
| ------------------------------------- | --------------------------------------------------------------------------------------- |
| **Errors**, anywhere                  | Fail. An error means Liquid that can break the storefront.                              |
| **Warnings in eBajra-authored files** | Fail. Zero tolerance for our own code.                                                  |
| **Warnings in upstream Dawn files**   | **Ratcheted** against `.theme-check-baseline.json` (currently 8). May fall, never rise. |

The ratchet exists because we keep pulling upstream Dawn. From the script's own header:

> every upstream file we touch for cosmetic reasons is a merge conflict we inherit forever, paid on every future upgrade, in exchange for nothing.

So a green run legitimately prints something like `ℹ 8 upstream Dawn warning(s), baseline 8. Not blocking; not ours to fix.` That is correct behaviour, not a misconfiguration. If a pull raises the count the gate fails; review the new warnings, then re-baseline deliberately with `npm run lint:green:rebaseline` (see §8 rule 6).

Note that `lint:green` uses a **wider** definition of "ours" than `follow:audit` does — see §7.

### E2E

Tests are tagged: `@static` needs no storefront and always runs; `@live` needs the dev proxy and is skipped when `127.0.0.1:9292` is unreachable. Override the target with `EBAJRA_BASE_URL`.

The six viewport projects are `mobile-375`, `mobile-749`, `tablet-750`, `tablet-989`, `desktop-1280`, `desktop-1920`. They straddle the 750px breakpoint exactly (749/750) and sit 1px below 990px. **There is no project at or just above 990px** — the 990–1279px band is covered only by `desktop-1280`, so check that range by hand when you touch a `min-width: 990px` rule.

---

## 5. UI discipline

Read `snippets/ebajra-tokens.liquid` before writing any CSS. It documents the reasoning; this is the checklist. `docs/ui-discipline.md` is the long form, `docs/primitives.md` the class-by-class reference.

**Token-first.** No literal colour, no off-scale length, ever. Every value resolves transitively to a Shopify theme setting or to a scale measured from the theme's actual usage. A hardcoded `#1a1a1a` is a pixel the merchant can no longer control from the Theme Editor. → TOKEN-001 (error), TOKEN-002 (warning).

**`1rem = 10px`.** Dawn sets `html { font-size: 62.5% }`. Every rem value in this codebase is `value × 10 = px`. The 8-point scale is _wrong here_ — the theme's four most-used spacings are `1rem`, `1.5rem`, `2rem`, `3rem`. Use `--ebajra-space-*`.

**Colours are raw `R,G,B` triplets.** Dawn emits `--color-foreground: 18,18,18` so alpha can be composed at the point of use. Our aliases preserve that.

```css
color: rgb(var(--ebajra-text)); /* ✓ */
color: rgba(var(--ebajra-text), var(--ebajra-alpha-muted)); /* ✓ */
color: var(--ebajra-text); /* ✗ → `color: 18,18,18` → invalid, dropped
                                   silently, inherits instead. This is the
                                   single most common bug in this theme. */
```

**Everything we author is `ebajra-` prefixed. No exceptions.** Dawn defines 200+ custom properties and several are live traps:

- `--font-size`, `--letter-spacing` — `component-rating.css` stores **unitless numbers** here and computes `calc(var(--font-size) * 1rem)`. Declaring either at `:root` with a length silently breaks star ratings; nothing errors.
- `--corner-radius` — referenced at `component-complementary-products.css:110` but **defined nowhere**, so that declaration is currently invalid and dropped. Define it and a dead rule silently _activates_, changing rendering somewhere unrelated to your diff.
- `--color-button-label`, `--color-secondary-button-label`, `--color-soldout-badge`, `--color-soldout-badge-label` — same hazard (`template-giftcard.css`).

The prefix makes all of this a non-issue. Keep it.

### Anything carrying a colour goes inside the scheme loop

A custom property's `var()` references are substituted at computed-value time **on the element where the property is declared**. They are not deferred to the use site; descendants inherit the already-substituted result. So `:root { --ebajra-border: … rgba(var(--ebajra-text), .15); }` freezes against the root scheme, and a section wrapped in `.color-scheme-3` silently draws a light-scheme border on a dark background. Nothing errors.

Consequently these are all emitted inside `{% for scheme in settings.color_schemes %}`, not on `:root`:

`--ebajra-border` · `--ebajra-border-strong` · `--ebajra-elevation-0` … `-4` · `--ebajra-focus-ring` — plus the colour aliases themselves.

Only the **numeric inputs** stay on `:root`: `--ebajra-border-w`, `--ebajra-focus-ring-w`, `--ebajra-focus-ring-offset`, and the rest of the space/type/z/duration scales. Resolving them inside the loop is correct because substitution reads the computed value on the declaring element, which inherits them.

The test is mechanical: **if a token's value contains a `var()` naming a colour token, it belongs in the loop.** → TOKEN-003 (error). The rule propagates taint to a fixed point, so a token built from a tainted token is caught too.

### Brand palette

Owner-decided, live as the `eBajra` preset in `config/settings_data.json` (Dawn's preset is retained alongside it so the theme can be reverted). The three brand constants are also exposed in the Theme Editor's **eBajra brand** group and emitted as scheme-**independent** triplets — the gold hairline is the same gold on a white section and a green one.

| Token                  | Hex           | Role                 |
| ---------------------- | ------------- | -------------------- |
| `--ebajra-brand-gold`  | `#BA8843`     | The metal accent.    |
| `--ebajra-brand-green` | `#1C3329`     | The dark surface.    |
| `--ebajra-brand-cream` | `#F5EEE8`     | The warm neutral.    |
| —                      | white / black | The stated neutrals. |

Five colour schemes:

| #   | Background      | Text  | Button |
| --- | --------------- | ----- | ------ |
| 1   | white `#FFFFFF` | green | gold   |
| 2   | cream `#F5EEE8` | green | green  |
| 3   | green `#1C3329` | cream | gold   |
| 4   | gold `#BA8843`  | green | green  |
| 5   | black `#000000` | cream | gold   |

The look is luxury/Rolex: every corner radius is `0` (variant pills stay pills at 40), generous whitespace, page width 1400.

**Measured contrast:**

| Pair                | Ratio     | Verdict                                                                    |
| ------------------- | --------- | -------------------------------------------------------------------------- |
| gold on white       | 3.14 : 1  | **Fails WCAG AA for body text** (needs 4.5:1). Passes AA large text (3:1). |
| gold on dark green  | 4.30 : 1  | **Fails AA for body text.** Passes large text.                             |
| black on gold       | 6.68 : 1  | Passes AA.                                                                 |
| green on white      | 13.50 : 1 | Passes AAA.                                                                |
| green on cream      | 11.70 : 1 | Passes AAA.                                                                |
| cream on dark green | 11.70 : 1 | Passes AAA.                                                                |

**The project owner was shown these numbers and chose to use `#BA8843` as-is in every role, including body text.** That is an accepted, deliberate risk — not an oversight. Do not "fix" it, do not substitute a darker gold, do not open it as a bug.

The safe-usage guidance still stands and is what you should follow by default: **gold is a metal, not an ink.** Use it for rules, borders, icons, fills and large display type. Where you need small copy on gold, black on gold measures 6.68:1.

### Typography

All-sans, tight and luxurious. Headings `archivo_n4`, body `assistant_n4`, both set through Shopify's font pickers so the merchant can change them.

- Tracking is in **`em`, not `rem`** — tracking is a proportion of the letterform, so it must scale with the type. Dawn's fixed `0.06rem` is imperceptible on a 62px heading and gappy on 11px legal copy.
- The brand's typographic signature is the **split**: `--ebajra-tracking-display` (`-0.02em`) and `-tight` (`-0.01em`) close display type up; `--ebajra-tracking-eyebrow` (`0.18em`) opens small uppercase labels right out, so they read as engraved rather than shouted. `-normal` (`0`) and `-wide` (`0.04em`) sit between.
- `--ebajra-display-sm/-md/-lg/-xl` are fluid `clamp()` values. These are **the only place viewport units are permitted in this system** — one declaration replaces a breakpoint pair and never lands on an awkward intermediate size.

### The rest of the checklist

**Breakpoints are 750px and 990px** (max-width forms: **749px** and **989px**), plus 1200/1400 for page-width tiers. These are measured, not chosen. Do not invent a breakpoint — a layout that reflows at 812px while its neighbours reflow at 750px creates an intermediate state nobody looks at and nobody tests. → RESPONSIVE-001 (warning).

**44px is our design bar**, not a gated one. `--ebajra-control-h` is `4.4rem` = 44px — WCAG 2.1 SC 2.5.5 (Target Size, **Level AAA**). Every interactive control inherits it so accessible hit area is the default, not something you remember. `--ebajra-control-h-sm` (36px) is below that bar and is only for controls nested inside an already-large target. A small icon can still carry a large target via padding or an `::after` overlay. → A11Y-002 warns only below **24px** (WCAG 2.2 SC 2.5.8, Level AA); everything between 24 and 44px passes the audit silently, so the 44px floor is a review responsibility.

**Never remove a focus indicator without replacing it.** Use `--ebajra-focus-ring` (two-layer: inner ring in the surface colour, outer in the text colour, so it stays visible on light _and_ dark schemes). If you must strip an outline, scope it to `:focus:not(:focus-visible)` so only mouse users are affected. → A11Y-001 (error).

**Body text never goes below `--ebajra-alpha-muted`** (0.62 ≈ 6:1 on white). `--ebajra-alpha-subtle` (0.38 ≈ 2.5:1) is for rules, dividers and disabled marks — non-text only.

**Never carry meaning by colour alone** (WCAG 1.4.1). Status is carried by icon **and** text. That is why `--ebajra-status` derives from the scheme foreground rather than hardcoding a red/green that would clash with the merchant's palette.

**All customer-facing copy is a translation key.** `{{ 'your.key' | t }}`, defined in `locales/en.default.json`. Shopify serves this store's locales. → I18N-001 (warning). `sections/ebajra-styleguide.liquid` is the single deliberate exception, documented in its own header.

**Do not fight Dawn's `.button`.** It is a 3-layer construction — element background, `::before` drop shadow, `::after` as a _faked_ border. `.ebajra-button` is standalone and uses real borders. Do not extend or override `.button`.

### Render the snippet before you write the classes

Six component snippets already emit the correct markup. **Reach for a snippet first**; drop to raw classes only when none covers the case.

| Snippet                     | Invocation                                                        |
| --------------------------- | ----------------------------------------------------------------- |
| `ebajra-button.liquid`      | `{% render 'ebajra-button', label: cta, variant: 'primary' %}`    |
| `ebajra-icon-button.liquid` | `{% render 'ebajra-icon-button', label: …, icon: 'icon-close' %}` |
| `ebajra-badge.liquid`       | `{% render 'ebajra-badge', label: …, variant: 'solid' %}`         |
| `ebajra-card.liquid`        | `{% render 'ebajra-card', title: …, href: …, image: … %}`         |
| `ebajra-field.liquid`       | `{% render 'ebajra-field', label: …, hint: …, error: … %}`        |
| `ebajra-media.liquid`       | `{% render 'ebajra-media', image: … %}`                           |

Each snippet's header documents its full parameter list — read it, since `render` is a closed scope and nothing leaks in from the caller. They handle what hand-written markup reliably gets wrong: output escaping, `aria-busy`/`aria-disabled` wiring, accessible names for icon-only controls, label↔control↔hint `aria-describedby` chains, and the stretched-link pattern on interactive cards.

**Copy is the caller's responsibility, and render arguments are filter-free.** A render argument fragment stops at the first `|`, so `label: 'x.y' | t` passes the raw key and reads the rest of the chain as further arguments — Shopify's own parser rejects the tag. Translate into a variable first:

```liquid
{%- assign cta = 'products.product.add_to_cart' | t -%}
{%- render 'ebajra-button', label: cta, variant: 'primary' -%}
```

`sections/ebajra-styleguide.liquid` renders every token and every primitive from the theme's own CSS; assign the `styleguide` template to a page to review the system by eye.

**Class API — when you do write markup by hand, build exactly these names, no others:**

`.ebajra-button` (`--primary --secondary --ghost --sm --lg --full --loading`, `__icon`) · `.ebajra-icon-button` (`--sm --lg --round --loading`) · `.ebajra-field` (`__label __control __input __hint __error`, `--invalid --disabled`) · `.ebajra-select` · `.ebajra-checkbox` · `.ebajra-radio` · `.ebajra-card` (`__media __body __title __text __footer`, `--interactive --flush`) · `.ebajra-surface` (`--raised --sunken --bordered`) · `.ebajra-badge` (`--solid --outline --sm`, `__icon`) · `.ebajra-stack` · `.ebajra-cluster` · `.ebajra-grid` · `.ebajra-container` · `.ebajra-media` · `.ebajra-skeleton` · `.ebajra-prose` · `.ebajra-visually-hidden` · `.ebajra-focusable`

### What the audit actually gates

`follow:audit` exits 1 **only on `error`**. With warnings alone it prints `⚠ PASSED WITH WARNINGS` and exits 0, so `npm run verify` stays green. Know which is which before you rely on a rule to catch you:

| Rule           | Tier | Scope                  | Severity  |
| -------------- | ---- | ---------------------- | --------- |
| SHOPIFY-001    | 1    | every file             | **error** |
| SHOPIFY-002    | 1    | every file             | **error** |
| SHOPIFY-003    | 1    | every file             | **error** |
| TOKEN-001      | 2    | eBajra files           | **error** |
| TOKEN-003      | 2    | `ebajra-tokens.liquid` | **error** |
| A11Y-001       | 2    | eBajra files           | **error** |
| TOKEN-002      | 2    | eBajra files           | warning   |
| RESPONSIVE-001 | 2    | eBajra files           | warning   |
| A11Y-002       | 2    | eBajra files           | warning   |
| I18N-001       | 2    | eBajra files           | warning   |

A warning is reported and reviewed, not enforced. Treat the four warning rules as a checklist you owe the reviewer, not a net that will catch you.

---

## 6. Motion layer

Scroll-reveal and smooth scrolling, driven entirely by data attributes. Files: `assets/ebajra-motion.js`, `assets/ebajra-motion.css`, `assets/vendor-motion-lenis.min.js`, plus an inline bootstrap in `layout/theme.liquid`.

### Why not Framer Motion

**Framer Motion was rejected because it is a React library and this is a server-rendered Liquid theme with no React runtime.** Adding React purely to animate markup Shopify already renders would wreck the performance a luxury storefront depends on. What we use instead:

- **Motion One** (`motion`) — same engine and same author as Framer Motion, framework-agnostic, built on the native Web Animations API.
- **Lenis** — smooth scroll.

### The bundle is committed to git

`scripts/build-vendor.mjs` tree-shakes both into `assets/vendor-motion-lenis.min.js` with esbuild: **88.7 KB minified, ~30 KB gzipped — 43% smaller** than shipping the two prebuilt bundles. It exposes one global, `window.EbajraVendor`.

- **Never load either library from a third-party CDN.** That is an uncontrolled runtime dependency on a checkout path, and SHOPIFY-001 fails the build on it.
- **The output is committed** because `shopify theme push` uploads `assets/` and does not run npm. An uncommitted bundle means a deployed theme with no animation layer. Re-run `npm run build:vendor` and commit the result whenever `motion` or `lenis` is bumped; `npm run build:vendor:check` catches a stale bundle in CI.
- Vendored and generated files are deliberately **not** `ebajra-` prefixed, so the Tier-2 audit rules skip minified vendor code.

### The API is markup, not JavaScript

No per-section JS. Ever.

| Attribute                     | Effect                                                                     |
| ----------------------------- | -------------------------------------------------------------------------- |
| `data-ebajra-reveal="…"`      | `fade` · `up` · `down` · `left` · `right` · `scale`                        |
| `data-ebajra-reveal-delay`    | Seconds before the animation starts.                                       |
| `data-ebajra-reveal-duration` | Seconds.                                                                   |
| `data-ebajra-reveal-once`     | `"false"` re-animates when scrolled away and back.                         |
| `data-ebajra-stagger`         | On a container: children reveal in sequence. Value = seconds between them. |
| `data-lenis-prevent`          | Opts a subtree out of smooth scroll (modals, maps, code blocks).           |

### The safety mechanism — the most important thing here

Hiding elements for an entrance animation risks orphaning content **forever** if the JS fails. So:

1. The hidden state is written as `html.ebajra-motion [data-ebajra-reveal] { opacity: 0 }`. **CSS alone can never hide content** — `.ebajra-motion` is a class only JavaScript adds.
2. The inline bootstrap in `layout/theme.liquid` adds that class, then starts a **2500 ms watchdog** that strips it again unless `window.__ebajraMotionReady` is set. Blocked by an extension, 404, thrown on an old engine — the content appears anyway.
3. Under `prefers-reduced-motion` the class is never added at all, so those users do no work and have nothing to undo.

A storefront must never be able to hide its own products. Preserve this if you touch the layer.

Also already handled, so do not re-solve it: `prefers-reduced-motion` is watched **live** rather than sampled once at load; Lenis is disabled on coarse pointers because native momentum scrolling is better and cheaper; `shopify:section:load` / `:reorder` / `shopify:block:select` rebind for the Theme Editor; a `MutationObserver` catches Section Rendering API swaps (cart drawer, facets, pagination) which fire no section events; `left`/`right` reveals flip under `dir="rtl"`; and anchor scrolls move **focus** as well as the viewport, so skip links keep working.

### Merchant controls

In the Theme Editor's **eBajra brand** group: `ebajra_motion_intensity` (`subtle` | `standard` | `expressive`) drives `--ebajra-reveal-distance/-duration/-scale` in `snippets/ebajra-tokens.liquid`. `ebajra_smooth_scroll` and `ebajra_scroll_reveal` are declared in `config/settings_schema.json` but are **not yet read** by the runtime — wire them before telling a merchant they work.

---

## 7. Repository map

| Path                         | Contents                                                                                                                                                                                                                                                                                                              |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `assets/`                    | CSS and JS, flat, served from Shopify's CDN. `base.css` + `component-*.css` + `section-*.css` are **upstream Dawn**. Ours: `ebajra-primitives.css` (the class API, loaded after `base.css` so our layer wins selector ties), `ebajra-motion.css`, `ebajra-motion.js`, and the generated `vendor-motion-lenis.min.js`. |
| `sections/`                  | Merchant-configurable page sections, each with a `{% schema %}`. Upstream Dawn, except `ebajra-styleguide.liquid`, which is ours.                                                                                                                                                                                     |
| `snippets/`                  | Reusable Liquid partials. Ours: `ebajra-tokens.liquid` (single source of truth for every visual value) plus the component snippets `ebajra-button`, `-icon-button`, `-badge`, `-card`, `-field`, `-media`.                                                                                                            |
| `templates/`                 | JSON page templates (`index.json`, `product.json`, `collection.json`, `cart.json`, `search.json`, `page.styleguide.json`, `customers/*.json`, …). These wire sections onto routes. Mostly Shopify-managed structure — prefer editing through the Theme Editor.                                                        |
| `layout/`                    | `theme.liquid` (**ours to modify** — it renders `{% render 'ebajra-tokens' %}` last inside the `{% style %}` block, after Dawn's scheme loop, links `ebajra-primitives.css` and `ebajra-motion.css` after `base.css`, and carries the motion bootstrap and watchdog) and `password.liquid`.                           |
| `config/`                    | `settings_schema.json` (the Theme Editor's shape, including the **eBajra brand** group — editable by us) and `settings_data.json` (**merchant state, written by the Theme Editor — never hand-edit**; holds the `Dawn` and `eBajra` presets, `eBajra` current).                                                       |
| `locales/`                   | 51 translation catalogues. `en.default.json` and `en.default.schema.json` are the ones you add keys to; the rest are **Shopify-managed** and are never hand-edited or reformatted (`.prettierignore` excludes the whole directory).                                                                                   |
| `scripts/`                   | `lint-green.mjs`, `follow-audit.mjs`, `build-vendor.mjs`, `vendor-entry.js`. Local tooling only. Never shipped, never executed on the storefront.                                                                                                                                                                     |
| `tests/e2e/`                 | Playwright specs.                                                                                                                                                                                                                                                                                                     |
| `docs/`                      | `backend-contract.md`, `ui-discipline.md`, `local-development.md`, `primitives.md`. `decisions/` (ADRs) does not exist yet — the first ADR creates it.                                                                                                                                                                |
| `.theme-check.yml`           | Theme Check config. Currently disables `MatchingTranslations` and `TemplateLength`, neither of them commented. §8 rule 6 requires a why-comment on any disable **you** add; treat these two as debt, not precedent.                                                                                                   |
| `.theme-check-baseline.json` | The upstream-warning ratchet consumed by `lint:green`. Written only by `npm run lint:green:rebaseline` — never hand-edited.                                                                                                                                                                                           |

### Two different definitions of "ours"

There is no single ownership test, and the difference has bitten people:

| Tool           | Test                                                                                          | Consequence                            |
| -------------- | --------------------------------------------------------------------------------------------- | -------------------------------------- |
| `follow:audit` | basename starts with `ebajra-`, **plus** `OWNED_FILES` (currently just `layout/theme.liquid`) | Tier-2 craft rules apply.              |
| `lint:green`   | basename starts with `ebajra-`, **or** the path starts with `scripts/` or `tests/`            | Held to **zero** Theme Check warnings. |

So a Liquid fixture under `tests/` is "ours" to `lint:green` even though it is not `ebajra-` prefixed. Beyond both tests, `docs/`, `playwright.config.ts`, `package.json`, `.prettierignore`, `.theme-check-baseline.json` and this file are all eBajra-authored. **Within the scanned theme directories** (`assets/ sections/ snippets/ layout/ templates/ config/ blocks/`), a non-`ebajra-` basename means upstream Dawn or generated vendor output.

---

## 8. Working agreement (humans and agents)

1. **Branch off `main`.** Name it `feat/…`, `fix/…`, `chore/…`, or `docs/…` with a short kebab-case description: `feat/ebajra-button-primitives`.
2. **Run `npm run verify` before every commit.** Both gates must pass. `lint:green` means zero errors and zero warnings in our files, with upstream Dawn warnings at or below the baseline; `follow:audit` means zero errors. Read the warnings it does not gate on — each is individually ignorable and collectively they train you to ignore the output.
3. **Never hand-edit `locales/*` or `config/settings_data.json`.** They are Shopify-managed. `locales/en.default.json` is the one exception: you add new translation keys there, and only there. Do not reformat any of them — `.prettierignore` keeps them out on purpose.
4. **Keep upstream Dawn mergeable.** Prefer adding an `ebajra-*` file over editing a Dawn file. When you must touch one, make the smallest possible change, and never reformat it. `git remote add upstream https://github.com/Shopify/dawn.git` should stay pullable.
5. **New visual value? Add a token.** Do not inline it. New component? Render an existing snippet, or use the class API in §5; do not invent class names outside it.
6. **Do not silence a check to get green.** No inline `theme-check-disable` for convenience, no widening `ALLOWED_HOSTS`, no adding your file to an exclusion list. If a rule is genuinely wrong for this theme, disable it explicitly in `.theme-check.yml` _with a comment saying why_. **One carve-out:** `npm run lint:green:rebaseline` after an upstream pull is not silencing a check — it is a reviewed, deliberate act. Look at the new upstream warnings first, and say in the commit message what they were.
7. **When in doubt about where data comes from, the answer is Shopify.** Re-read §2. If it still seems like you need something outside Shopify, you need an ADR in `docs/decisions/`, agreed before any code lands — not a fetch call and an apology in the PR description.
