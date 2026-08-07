# The Backend Contract

> **The rule:** _All backend functionality must come from Shopify itself._
>
> There is no eBajra server. There is no eBajra database. There is no
> third-party API in the request path. Every byte of commerce data on this
> storefront originates from, and is written back to, Shopify.

This document is the authoritative reference for how this storefront talks to
Shopify — every endpoint, every payload, every component that owns one — and
the justification for why it may talk to nothing else.

It is descriptive, not aspirational. Everything below was read out of the
working tree and is cited `file:line`. If the code and this document disagree,
the code is right and this document is a bug.

---

## Table of contents

1. [The rule, and why it is not negotiable](#1-the-rule-and-why-it-is-not-negotiable)
2. [The Cart AJAX API](#2-the-cart-ajax-api)
3. [Why `routes.*`, never a hardcoded path](#3-why-routes-never-a-hardcoded-path)
4. [The Section Rendering API](#4-the-section-rendering-api)
5. [`{% form %}` tags](#5--form--tags)
6. [The pub/sub event bus](#6-the-pubsub-event-bus)
7. [The custom-element layer](#7-the-custom-element-layer)
8. [How to add a feature: the decision tree](#8-how-to-add-a-feature-the-decision-tree)
9. [How the rule is enforced](#9-how-the-rule-is-enforced)

---

## 1. The rule, and why it is not negotiable

### 1.1 What the rule says

Cart, checkout, customers, inventory, search, pricing, discounts, taxes,
shipping and payments are **Shopify's responsibility**. Data reaches the page
through exactly five channels, and no others:

| Channel                   | Mechanism                                                                                                 |
| ------------------------- | --------------------------------------------------------------------------------------------------------- |
| Server-rendered Liquid    | `cart`, `product`, `customer`, `collection`, `shop`, `settings`, … objects evaluated on Shopify's servers |
| The Cart AJAX API         | `/cart/add.js`, `/cart/change.js`, `/cart/update.js`, `/cart.json`, `/cart.js`                            |
| The Section Rendering API | `?section_id=…` and `?sections=…&sections_url=…`                                                          |
| Shopify `{% form %}` tags | Native form POSTs to Shopify-owned action URLs                                                            |
| Metafields                | Merchant- or app-authored structured data, read through Liquid                                            |

Anything that is not one of those five is a violation.

### 1.2 Why

**A theme is not an application.** Liquid does not run in the browser. It runs
on Shopify's servers, in the same request that resolves the customer's market,
currency, locale, customer session, applicable discounts, tax treatment and
inventory position. Every one of those facts is _contextual_ — it depends on
who is asking, from where, signed in as whom. The moment the client
reimplements one of them, it reimplements it **without that context**, and it
will be wrong for some subset of customers in a way nobody notices until a
support ticket arrives.

Concretely, here is what Shopify already computed for us in
`sections/main-cart-items.liquid`:

```liquid
{{ item.original_line_price | money }}
<!-- line 428 -->
{{ item.final_line_price | money }}
<!-- line 435 -->
{{ cart | item_count_for_variant: item.variant.id }}
<!-- line 273 -->
```

`| money` is not "format a number." It is _format this amount in the currency
of the market this request resolved to, using that market's separators,
symbol placement and rounding rules._ A client-side
`(cents / 100).toFixed(2)` gets that right for exactly one market and silently
wrong for the rest. `item.final_line_price` already has every discount
allocation applied, in the right order, including ones that only exist because
this customer is in a particular segment.

**A second source of truth is a second answer.** The instant a cart total is
cached anywhere but Shopify, two systems believe they own the same fact. They
will disagree — after checkout completes in another tab, after inventory moves,
after a discount expires mid-session — and the customer will see a number that
is not the number they are charged. There is no way to make that eventually
consistent that is cheaper than simply not doing it.

**Third parties are a liability we did not price in.** A non-Shopify host in
the request path is an availability dependency (their outage is our outage), a
performance dependency (their p99 is our p99), a security dependency (their XSS
is our XSS, executing on a page that handles carts), and a compliance
dependency (their data handling is our data handling). Shopify's uptime is a
thing we bought. Nobody else's is.

---

## 2. The Cart AJAX API

Five endpoints exist. This theme uses four of them — three mutations and a
read — and it reaches the read through **two** URL forms.

| Endpoint          | Route global                    | Method | Used by                                                             |
| ----------------- | ------------------------------- | ------ | ------------------------------------------------------------------- |
| `/cart/add.js`    | `routes.cart_add_url`           | POST   | `product-form.js:49`                                                |
| `/cart/change.js` | `routes.cart_change_url`        | POST   | `cart.js:191`                                                       |
| `/cart/update.js` | `routes.cart_update_url`        | POST   | `cart.js:365`, `quick-order-list.js:349`, `quick-add-bulk.js:125`   |
| `/cart.json`      | `` `${routes.cart_url}.json` `` | GET    | `cart.js:49`, `product-form.js:171`, `cart-notification.js:44`      |
| `/cart.js`        | `` `${routes.cart_url}.js` ``   | GET    | `standard-actions-override.js:93`, always with a `?sections=` query |
| `/cart/clear.js`  | —                               | —      | **Not used in this theme**                                          |

Both read forms return the same cart object. They are not interchangeable in
practice: the one `.js` call site is the only place that appends `?sections=`,
which makes it a read **and** a re-render in a single round trip. That is a
different mechanism with different semantics — see §4.3.

### 2.1 `/cart/add.js` — add a line item

**Owner:** `<product-form>` — `assets/product-form.js`.

**Trigger.** The element intercepts the native submit of the
`{% form 'product' %}` it wraps:

```js
this.form.addEventListener('submit', this.onSubmitHandler.bind(this)); // product-form.js:10
```

**Request config** (`product-form.js:30-43`) — note the two deliberate
deviations from `fetchConfig()`:

```js
const config = fetchConfig('javascript');
config.headers['X-Requested-With'] = 'XMLHttpRequest'; // :31
delete config.headers['Content-Type']; // :32
const formData = new FormData(this.form); // :34
config.body = formData; // :43
```

`Content-Type` is **deleted on purpose**. `fetchConfig()`
(`global.js:303-308`) sets `application/json`, but the body here is a
`FormData`. Leaving the header in place would prevent the browser from
generating the `multipart/form-data` boundary and the request would be
unparseable. `Accept: application/javascript` (from `fetchConfig('javascript')`)
is what makes Shopify return JSON rather than a redirect.

**Payload.** Whatever the `{% form 'product' %}` serialises — at minimum
`id` (the variant id) and `quantity`, plus any `properties[…]`, selling-plan
and gift-card-recipient fields the form carries. To that, the component appends
the Section Rendering bundle:

<!-- prettier-ignore -->
```js
formData.append(
  'sections',
  this.cart.getSectionsToRender().map((section) => section.id)   // :36-39
);
formData.append('sections_url', window.location.pathname);       // :40
```

`this.cart` is resolved once in the constructor as
`document.querySelector('cart-notification') || document.querySelector('cart-drawer')`
(`product-form.js:11`). When neither exists — the merchant chose the "cart
page" cart type — no sections are requested and the component navigates
instead:

```js
} else if (!this.cart) {
  this.resolveCartLinesUpdate(linesUpdateDeferred);
  window.location = window.routes.cart_url;    // product-form.js:72
  return;
}
```

**Response.** `/cart/add.js` returns **the line item that was added**, _not the
post-mutation cart_. There is no `item_count`, no `total_price`, no `items`
array. When `sections` were requested, a `sections` map is merged in. On
failure the response carries `status`, `description` and `message`
(`product-form.js:52-58`).

This shape is the reason `CartItems.fetchCartData()` exists:

```js
// Fetches the full cart shape (used to resolve the cart:lines-update event
// promise after /cart/add.js, which only returns the added line — not the
// post-mutation cart aggregates). De-duplicated across concurrent callers.
static fetchCartData() { … }                     // cart.js:44-59
```

### 2.2 `/cart/change.js` — set the quantity of one existing line

**Owner:** `<cart-items>` and its subclass `<cart-drawer-items>` —
`assets/cart.js:169-269`, `assets/cart-drawer.js:125-140`.

**Trigger.** A debounced `change` on any quantity input
(`cart.js:21-25`, `ON_CHANGE_DEBOUNCE_TIMER = 300` from `constants.js:1`), or a
click on `<cart-remove-button>`, which is just `updateQuantity(index, 0)`:

```js
cartItems.updateQuantity(this.dataset.index, 0, event); // cart.js:8
```

**Payload** (`cart.js:184-189`), `Content-Type: application/json`:

```js
const body = JSON.stringify({
  line, // 1-based line index
  quantity, // 0 = remove
  sections: sectionsToRender.map((section) => section.section),
  sections_url: window.location.pathname,
});
```

`line` is one-based. That is why the Liquid writes
`data-index="{{ item.index | plus: 1 }}"`
(`main-cart-items.liquid:283`, `snippets/cart-drawer.liquid:334`) and why the response
is read back as `parsedState.items[line - 1]` at `cart.js:232`.

**The sections array is captured _before_ the fetch, deliberately:**

```js
// Cache sections before the fetch so we read dataset.id while elements still exist in the DOM
const sectionsToRender = this.getSectionsToRender(); // cart.js:181-182
```

`getSectionsToRender()` reads `document.getElementById('main-cart-items').dataset.id`
(`cart.js:148`). Calling it after the response has already replaced the DOM
would dereference a detached node.

**Response.** The **full cart object** — `item_count`, `items[]`,
`total_price`, `currency`, `token`, … — plus `sections`. On a rejected mutation
it returns `errors` instead (`cart.js:198`).

### 2.3 `/cart/update.js` — set many lines at once, or write cart-level fields

Three distinct callers, two distinct payload shapes.

**(a) The cart note.** Owner: `<cart-note>` — `cart.js:351-415`, mounted at
`snippets/cart-drawer.liquid:499`.

```js
const body = JSON.stringify({ note: newNote }); // cart.js:364
fetch(`${routes.cart_update_url}`, { ...fetchConfig(), ...{ body } }); // cart.js:365
```

Debounced on `input` at 300 ms. Returns the full cart; no sections are
requested, so the DOM is not re-rendered — the note is already in the textarea.

**(b) Quick order list.** Owner: `<quick-order-list>` —
`quick-order-list.js:333-376`.

```js
const body = JSON.stringify({
  updates: items, // { variantId: qty, … }
  sections: this.getSectionsToRender().map(({ section }) => section),
  sections_url: `${url}?page=${this.currentPage}`, // :340-344
});
```

`updates` is keyed by **variant id**, not line index — which is what makes
`/cart/update.js` the right endpoint for a bulk grid where lines may not exist
yet. `sections_url` carries the pagination cursor so the re-rendered section
comes back on the same page the user is looking at.

**(c) Bulk quick-add.** Owner: `<quick-add-bulk>` —
`quick-add-bulk.js:114-155`. Same `{ updates, sections, sections_url }` shape;
`sections_url` is built by `getSectionsUrl()` (`quick-add-bulk.js:107-112`),
which preserves the `page` query parameter.

Both (b) and (c) inherit their request batching from `BulkAdd`
(`global.js:1265-1406`), which queues per-variant changes and flushes them every
`ASYNC_REQUEST_DELAY = 250` ms (`global.js:1266`, `:1278-1286`) so a user
tabbing through twenty inputs produces a handful of requests rather than twenty.

### 2.4 `/cart.json` — read the cart, mutate nothing

`GET`, no body, no headers beyond the default. Returns the full cart object.
Three callers, each with a specific reason:

| Caller                                     | Line                      | Why                                                                                                      |
| ------------------------------------------ | ------------------------- | -------------------------------------------------------------------------------------------------------- |
| `CartItems.fetchCartData()`                | `cart.js:49`              | `/cart/add.js` returned only the added line; the `cart:lines-update` event promise needs cart aggregates |
| `ProductForm.resolveCartLinesUpdate()`     | `product-form.js:171`     | Fallback for when `cart.js` was not loaded on this template (see `main-cart-items.liquid:22-24`)         |
| `CartNotification.dispatchCartViewEvent()` | `cart-notification.js:44` | The notification's outer element was server-rendered pre-add, so its `cart` object is stale              |

`fetchCartData()` de-duplicates concurrent callers through a static promise
that clears itself on settle (`cart.js:47-59`) — a burst of adds produces one
request, not one per add.

`cart-notification.js:32-38` carries an unusually honest comment explaining why
this fetch has not been eliminated:

<!-- prettier-ignore -->
> The notification's outer element is server-rendered once at page load, so its
> `cart` Liquid object reflects the pre-add state. […] Migrating to the factory + filter
> would require re-rendering the notification element itself in sections, which
> is out of scope for this PR.

The "factory + filter" is `window.StandardEvents.createViewEventElement` plus
the `standard_event_data` Liquid filter — §6.6.

### 2.5 `/cart/clear.js` — not used

No reference exists anywhere in `assets/`, `sections/`, `snippets/`, `layout/`,
`templates/` or `config/`. Removing every line is expressed as N calls to
`/cart/change.js` with `quantity: 0`, because that is what the per-line remove
button already does and there is no UI that clears the whole cart at once.

If one is ever added: `POST /cart/clear.js`, no body, returns the emptied cart.
It must still be reached through `routes.cart_url` — there is no
`routes.cart_clear_url`, so it would be composed as
`` `${routes.cart_url}/clear.js` ``.

---

## 3. Why `routes.*`, never a hardcoded path

### 3.1 Where the global comes from

`layout/theme.liquid:402-410`:

```liquid
<script>
  window.shopUrl = '{{ request.origin }}';
  window.routes = {
    cart_add_url: '{{ routes.cart_add_url }}',
    cart_change_url: '{{ routes.cart_change_url }}',
    cart_update_url: '{{ routes.cart_update_url }}',
    cart_url: '{{ routes.cart_url }}',
    predictive_search_url: '{{ routes.predictive_search_url }}',
  };
</script>
```

Liquid's `routes` object is evaluated **per request**, on Shopify's servers,
with full knowledge of which market and locale this request resolved to.

### 3.2 The failure a hardcoded path actually causes

This is not style. Here is the mechanism.

On a store with more than one market or more than one published language,
Shopify serves **locale-prefixed URLs**. A Canadian visitor browsing in English
is on `/en-ca/...`; every storefront URL Shopify emits for that request carries
that prefix:

```
routes.cart_add_url  →  /en-ca/cart/add.js
routes.cart_url      →  /en-ca/cart
```

Now suppose a component posts to a literal `'/cart/add.js'`.

1. The request lands on the **primary market's** cart, not the Canadian one.
2. Shopify resolves that cart in the primary market's context — so the line is
   priced in the primary market's currency, with the primary market's price
   adjustments and its tax treatment.
3. The response comes back `200 OK`. Nothing throws. The item appears in the
   cart drawer.
4. The prices rendered in the drawer are now the **primary market's** prices,
   because they were formatted by Liquid in that context.
5. The customer clicks checkout and is charged an amount that does not match
   what the product page quoted them.

The failure is silent, it is only reproducible on a multi-market store, it is
invisible in single-market development, and it manifests as a pricing dispute
rather than an error. That is the worst possible combination of properties for
a bug, and it is exactly what `routes.*` prevents.

The same argument applies to `routes.predictive_search_url`
(`predictive-search.js:183`): search results are locale-scoped, and a hardcoded
`/search/suggest` returns the primary locale's products to a customer browsing
in another language.

### 3.3 Known upstream wart: the `'/cart'` fallback

`assets/standard-actions-override.js:91-93`:

```js
// `routes` is a Dawn global, but don't assume it's defined.
const cartUrl = (typeof routes !== 'undefined' && routes?.cart_url) || '/cart';
const url = `${cartUrl}.js${sectionsQuery}`;
```

This is a **literal, unprefixed path** and it is a genuine (if narrow) instance
of the failure described above. It is documented here rather than fixed because
the fix is not obviously an improvement, and because pretending it does not
exist would make this document less trustworthy than the code.

The honest assessment:

- **When it fires.** Only when `window.routes` is undefined at the moment
  `refreshDawnCartUI()` runs. `theme.liquid:404` defines it in a synchronous
  inline `<script>` in `<body>`, and this file's entry point waits for
  `DOMContentLoaded` (`standard-actions-override.js:153-157`). So in a
  correctly rendered page it never fires.
- **What it protects against.** This file reconfigures
  `window.Shopify.actions`, a bundle injected by Storefront Renderer that may
  execute in contexts where `theme.liquid`'s script block has not run. The
  fallback keeps the refresh from throwing a `ReferenceError` there.
- **Why the audit does not flag it.** `SHOPIFY-002`'s `isRequestish` heuristic
  (`follow-audit.mjs:313-314`) only fires when the literal appears _at a request
  site_ — inside `fetch(…)`, an `action=`, an `.href`, or a `url:`/`url=`
  assignment. Here the literal is bound to a local named `cartUrl`, which
  matches none of those. This is a deliberate trade: the heuristic is tuned to
  avoid false positives on Liquid comparisons and CSS selectors, and that
  tuning costs it this case.
- **What to do about it.** Do not copy this pattern. If you need the same
  defensiveness, prefer failing loudly (`if (typeof routes === 'undefined')
return;`) over silently posting to a possibly-wrong market root. If you touch
  this file, fixing it is welcome.

### 3.4 Available route globals

`window.routes` exposes exactly five keys (`theme.liquid:405-409`). Anything
else — `routes.search_url`, `routes.account_url`,
`routes.all_products_collection_url` — exists in **Liquid** but is **not** on
the JS global. Use it in Liquid and pass the result into JS via a data
attribute; do not reconstruct it client-side.

Liquid-side usage in this theme:

| Route                                | Used at                                                                     |
| ------------------------------------ | --------------------------------------------------------------------------- |
| `routes.cart_url`                    | `main-cart-items.liquid:54` (form action), `snippets/cart-drawer.liquid:85` |
| `routes.all_products_collection_url` | `main-cart-items.liquid:35,42`, `snippets/cart-drawer.liquid:45`            |
| `routes.account_login_url`           | `main-cart-items.liquid:49`, `snippets/cart-drawer.liquid:52`               |

Two components resolve their own URLs from a **Liquid-rendered data
attribute** rather than a global, which is the correct pattern when no
`routes.*` key exists:

```js
const variantSectionUrl = `${rootUrl}variants/${variantId}/?section_id=pickup-availability`;
//                          ^ this.dataset.rootUrl — pickup-availability.js:18-22

fetch(`${this.dataset.url}&product_id=${productId}&section_id=${this.dataset.sectionId}`);
//      ^ product recommendations — global.js:1218
```

---

## 4. The Section Rendering API

### 4.1 Why it exists

This is the single most important mechanism in the theme, and its purpose is
easy to state: **it lets the page update without the client learning anything
about commerce.**

When a quantity changes, the cart subtotal changes, the discount allocations
change, the tax note may change, the free-shipping threshold message may
change, and the cart bubble count changes. A conventional SPA would fetch JSON
and re-render all of that in JavaScript — which means reimplementing money
formatting, discount ordering, tax-inclusive vs tax-exclusive display, and
inventory rules, in a language that cannot see the market context.

The Section Rendering API asks Shopify to **re-run the Liquid** and hand back
finished HTML. The client's entire job becomes `element.innerHTML = html`.
Pricing logic stays in exactly one place: Shopify's servers. This is what
Dawn's own README means by _"Business logic and platform primitives such as
translations and money formatting don't belong on the client."_

### 4.2 Form 1 — `?section_id=<id>`, one section, HTML response

Append `section_id` to any storefront URL. The response is the rendered HTML
of that section alone, wrapped in its `.shopify-section` div. It is a plain
`GET`; the response is `text/html`, so callers use `response.text()` and a
`DOMParser`.

Every use in the theme:

| Call site                   | URL                                                                | Extracts                                                     |
| --------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------ |
| `cart.js:114`               | `${routes.cart_url}?section_id=cart-drawer`                        | `cart-drawer-items`, `.cart-drawer__footer` (`:118`)         |
| `cart.js:131`               | `${routes.cart_url}?section_id=main-cart-items`                    | `cart-items` innerHTML (`:135-136`)                          |
| `facets.js:51`              | `${location.pathname}?section_id=${section}&${searchParams}`       | `#ProductGridContainer`, `#ProductCount`, `.js-filter` nodes |
| `predictive-search.js:183`  | `${routes.predictive_search_url}?q=…&section_id=predictive-search` | `#shopify-section-predictive-search` (`:198`)                |
| `product-info.js:160`       | `${url}?section_id=${this.sectionId}&option_values=…`              | `product-info` (`:110`)                                      |
| `product-info.js:359`       | `${this.dataset.url}?variant=…&section_id=${this.dataset.section}` | variant-specific fragments                                   |
| `pickup-availability.js:22` | `${rootUrl}variants/${id}/?section_id=pickup-availability`         | `.shopify-section` (`:29`)                                   |
| `global.js:658`             | `${productUrl}?section_id=bulk-quick-order-list`                   | `.quick-order-list-container` parent                         |
| `global.js:1218`            | `${this.dataset.url}&product_id=…&section_id=…`                    | `product-recommendations`                                    |
| `quick-add-bulk.js:90`      | `${this.getSectionsUrl()}?section_id=${this.sectionId}`            | section body                                                 |
| `quick-order-list.js:186`   | `${url}?section_id=${section}&page=${n}`                           | section body                                                 |

Note `facets.js`: filtering, sorting and pagination on collection and search
pages are **entirely** this mechanism. `FacetFiltersForm.renderPage()`
(`facets.js:32-60`) serialises the filter form into a query string, asks
Shopify to re-render `#product-grid` with those parameters, and swaps in the
result — including the facet counts, which Shopify computed. The client never
filters a product. It also memoises responses by URL in
`FacetFiltersForm.filterData` (`facets.js:54-56`, `:118`), which is a _response
cache keyed on the exact request_, not a model of the catalogue — going back to
a previously seen filter state is free, and any new state is a fresh request.

### 4.3 Form 2 — `sections=<a,b,c>` + `sections_url`, bundled into a JSON response

The Cart AJAX endpoints accept two extra parameters:

- `sections` — a comma-joined list of **section names** to render
- `sections_url` — the URL whose context to render them in

The mutation response then carries a `sections` map, keyed by section name,
whose values are HTML strings. One round trip performs the mutation _and_
returns every fragment that mutation invalidated.

```js
const body = JSON.stringify({
  line,
  quantity,
  sections: sectionsToRender.map((section) => section.section),
  sections_url: window.location.pathname, // cart.js:184-189
});
```

`sections_url` matters more than it looks. Sections render differently
depending on the page they are on — `main-cart-footer` needs the cart page's
context, a paginated quick-order-list needs its page number. Hence
`quick-order-list.js:343` sends `` `${url}?page=${this.currentPage}` `` rather
than a bare path.

There is also a **read-only** variant of this form, used after the Storefront
API mutates the cart out from under us:

```js
const sectionsQuery = sections.size ? `?sections=${[...sections.keys()].join(',')}` : '';
const url = `${cartUrl}.js${sectionsQuery}`; // standard-actions-override.js:88-93
```

`GET /cart.js?sections=a,b` returns the cart _plus_ the rendered sections,
without mutating anything.

### 4.4 The `getSectionsToRender()` contract

Every component that needs post-mutation re-rendering exposes
`getSectionsToRender()`, returning an array of descriptors. **The shape is not
uniform across components, and that is a real hazard.**

Two patterns coexist. `standard-actions-override.js:55-59` documents them
better than anything else in the tree:

> Two patterns coexist in `getSectionsToRender()`:
>
> - `cart-items` style: `entry.section` is the parent Liquid section id,
>   `entry.selector` is a child node inside it.
> - `cart-drawer` / `cart-notification` style: `entry.id` **IS** the mount;
>   there is no parent wrapper.

**Pattern A — `{ id, section, selector }`.** `id` is a **DOM element id**,
`section` is the **Liquid section name**, `selector` is a child inside it.
Consumed by `cart.js:223-231`.

`CartItems.getSectionsToRender()` — `cart.js:144-167`:

| `id` (DOM element)      | `section` (Liquid section)           | `selector` (replaced) |
| ----------------------- | ------------------------------------ | --------------------- |
| `main-cart-items`       | `…dataset.id` of `#main-cart-items`  | `.js-contents`        |
| `cart-icon-bubble`      | `cart-icon-bubble`                   | `.shopify-section`    |
| `cart-live-region-text` | `cart-live-region-text`              | `.shopify-section`    |
| `main-cart-footer`      | `…dataset.id` of `#main-cart-footer` | `.js-contents`        |

The two `dataset.id` lookups read `data-id="{{ section.id }}"` off the Liquid —
`main-cart-items.liquid:55` and `main-cart-footer.liquid:22-23`. That indirection
exists because a section's _runtime_ id on a JSON template is generated
(`template--22224696705326__main`), not equal to its filename.

`CartDrawerItems.getSectionsToRender()` — `cart-drawer.js:126-139`:

| `id`               | `section`          | `selector`         |
| ------------------ | ------------------ | ------------------ |
| `CartDrawer`       | `cart-drawer`      | `.drawer__inner`   |
| `cart-icon-bubble` | `cart-icon-bubble` | `.shopify-section` |

`QuickAddBulk.getSectionsToRender()` — `quick-add-bulk.js:157-174` — same
pattern, three entries including `CartDrawer`.

Consumption (`cart.js:223-231`):

```js
sectionsToRender.forEach((section) => {
  const elementToReplace =
    document.getElementById(section.id).querySelector(section.selector) || document.getElementById(section.id);
  elementToReplace.innerHTML = this.getSectionInnerHTML(
    parsedState.sections[section.section], // ← keyed by .section
    section.selector,
  );
});
```

**Pattern B — `{ id, selector? }`.** Here `id` is the **Liquid section name**
_and_ the DOM element id; there is no wrapper.

`CartDrawer.getSectionsToRender()` — `cart-drawer.js:102-112`:

| `id`               | `selector`    | Replaced element                              |
| ------------------ | ------------- | --------------------------------------------- |
| `cart-drawer`      | `#CartDrawer` | `document.querySelector('#CartDrawer')`       |
| `cart-icon-bubble` | _(none)_      | `document.getElementById('cart-icon-bubble')` |

`CartNotification.getSectionsToRender()` — `cart-notification.js:79-92`:

| `id`                        | `selector`                                             |
| --------------------------- | ------------------------------------------------------ |
| `cart-notification-product` | `[id="cart-notification-product-${this.cartItemKey}"]` |
| `cart-notification-button`  | _(none → `.shopify-section`)_                          |
| `cart-icon-bubble`          | _(none → `.shopify-section`)_                          |

`this.cartItemKey` is assigned from the `/cart/add.js` response _before_
`getSectionsToRender()` is called (`cart-notification.js:67-68`) — the selector
is dynamic because the notification must show the specific line just added.

Consumption (`cart-drawer.js:83-90`, `cart-notification.js:68-73`):

```js
sectionElement.innerHTML = this.getSectionInnerHTML(
  parsedState.sections[section.id], // ← keyed by .id
  section.selector,
);
```

**The consequence, and the thing that will bite you.** The producer of the
`sections` request parameter differs between the two:

```js
// product-form.js:36-39 — reads .id
formData.append('sections', this.cart.getSectionsToRender().map((section) => section.id));

// cart.js:187 — reads .section
sections: sectionsToRender.map((section) => section.section),
```

Both are correct _for their own consumers_. If you add a
`getSectionsToRender()` entry, you must know which pattern the element follows,
and you must set the key the request builder reads — otherwise `sections`
contains `undefined`, Shopify renders nothing for it, and
`parsedState.sections[…]` is `undefined` at swap time. `getSectionInnerHTML()`
(`cart.js:320-322`) will then throw on a null `querySelector` result, inside the
`.then()`, and surface as the generic `window.cartStrings.error` from the catch
at `cart.js:258-264`. The stack will point at the parser, not at your typo.

`standard-actions-override.js:52` is the one place that handles both:

```js
const sectionId = entry.section ?? entry.id;
```

### 4.5 The `?section_id=` fallback path

`CartItems.onCartUpdate()` (`cart.js:112-142`) does **not** use the bundled
form. It refetches with `?section_id=` instead. This is the path taken when
some _other_ component published `cart-update` — the subscriber at
`cart.js:38-41` — because that publisher already spent its round trip and the
sections it asked for were not necessarily ours.

Note the guard:

```js
this.cartUpdateUnsubscriber = subscribe(PUB_SUB_EVENTS.cartUpdate, (event) => {
  if (event.source === 'cart-items') return; // cart.js:38-39
  return this.onCartUpdate();
});
```

Without it, `CartItems` would refetch in response to its own publish at
`cart.js:256` — an infinite loop.

The drawer branch (`cart.js:113-129`) replaces **two** selectors, using
`replaceWith` rather than `innerHTML` because the elements are custom elements
that must be re-upgraded:

```js
const selectors = ['cart-drawer-items', '.cart-drawer__footer'];
```

---

## 5. `{% form %}` tags

`{% form %}` is Shopify's server-side form. It emits the correct `action`,
`method`, CSRF token and hidden fields for its type. **You never write the
action URL.** The `form` object it yields exposes `form.errors`,
`form.posted_successfully?` and type-specific fields, which Liquid renders on
the response.

Complete inventory:

| Type                         | Location(s)                                                                                                                                             | Posts to                              |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| `product`                    | `snippets/buy-buttons.liquid:39`, `snippets/card-product.liquid:343`, `sections/featured-product.liquid:150`                                            | `/cart/add`                           |
| `product` (installments)     | `sections/main-product.liquid:139`                                                                                                                      | Shop Pay Installments banner          |
| `localization`               | `sections/header.liquid:230,241`, `snippets/header-drawer.liquid:173,186`, `sections/footer.liquid:263,274`, `sections/announcement-bar.liquid:142,153` | `/localization`                       |
| `contact`                    | `sections/contact-form.liquid:32`                                                                                                                       | `/contact`                            |
| `customer` (newsletter)      | `sections/footer.liquid:173`, `sections/newsletter.liquid:48`, `sections/email-signup-banner.liquid:75`                                                 | `/contact#newsletter`                 |
| `customer_login`             | `sections/main-login.liquid:83`                                                                                                                         | `/account/login`                      |
| `guest_login`                | `sections/main-login.liquid:163`                                                                                                                        | `/account/login` (guest order lookup) |
| `recover_customer_password`  | `sections/main-login.liquid:30`                                                                                                                         | `/account/recover`                    |
| `create_customer`            | `sections/main-register.liquid:21`                                                                                                                      | `/account`                            |
| `reset_customer_password`    | `sections/main-reset-password.liquid:24`                                                                                                                | `/account/reset/…`                    |
| `activate_customer_password` | `sections/main-activate-account.liquid:24`                                                                                                              | `/account/activate/…`                 |
| `customer_address`           | `sections/main-addresses.liquid:36` (new), `:195` (edit)                                                                                                | `/account/addresses`                  |
| `new_comment`                | `sections/main-article.liquid:133`                                                                                                                      | `/blogs/<blog>/<article>/comments`    |
| `storefront_password`        | `sections/main-password-header.liquid:62`                                                                                                               | `/password`                           |

### 5.1 The product form is progressive enhancement

`{% form 'product' %}` posts natively to `/cart/add` and works with JavaScript
disabled — the browser follows the redirect to the cart page.
`<product-form>` intercepts the submit (`product-form.js:10`), calls
`evt.preventDefault()` (`:21`) and performs the `.js` variant instead. The
enhancement is additive; remove the script and the form still functions.

### 5.2 The checkout form is _not_ a `{% form %}` tag

The cart page and drawer wrap their contents in a plain HTML form:

```liquid
<form action='{{ routes.cart_url }}' class='cart__contents critical-hidden' method='post' id='cart'>
```

— `sections/main-cart-items.liquid:54`; drawer equivalent at `snippets/cart-drawer.liquid:84-89`.

Submission is driven by named submit buttons, associated across DOM boundaries
via the `form` attribute:

```liquid
<button type='submit' id='CartDrawer-Checkout' name='checkout' form='CartDrawer-Form'>
```

— `snippets/cart-drawer.liquid:578-583`; cart page equivalents at
`main-cart-footer.liquid:33` and `:116` with `form="cart"`.

`name="checkout"` is the whole mechanism: `POST /cart` with a `checkout`
parameter is how Shopify is told to create a checkout. There is no
`/checkout` fetch, no API call, and nothing in this theme constructs a checkout
URL. **Do not add one.**

Note also `name="updates[]"` on every quantity input
(`main-cart-items.liquid:270`, `snippets/cart-drawer.liquid:321`). That is the no-JS
path: submitting the form without the AJAX layer sends all quantities to
`/cart` at once. The same markup serves both.

---

## 6. The pub/sub event bus

`assets/pubsub.js` — 25 lines, no dependencies, module-scope `subscribers`
object. This is the **only sanctioned way for components to talk to each
other**. No component may reach into another's internals.

### 6.1 The API

```js
function subscribe(eventName, callback)   // pubsub.js:3-15  → returns unsubscribe()
function publish(eventName, data)         // pubsub.js:17-25 → returns Promise
```

Two properties that are load-bearing:

**`subscribe` returns its own unsubscribe closure** (`pubsub.js:10-15`). Store
it and call it in `disconnectedCallback()`. Both consumers do:

```js
cartUpdateUnsubscriber = undefined;                                  // cart.js:28
connectedCallback()    { this.cartUpdateUnsubscriber = subscribe(…); }  // cart.js:38
disconnectedCallback() { if (this.cartUpdateUnsubscriber) this.cartUpdateUnsubscriber(); }  // cart.js:61-65
```

Sections are re-rendered constantly by the Section Rendering API. A component
that subscribes without unsubscribing leaks a handler on every swap, and those
handlers hold references to detached DOM.

**`publish` returns `Promise.all` of every subscriber's return value**
(`pubsub.js:19-21`). Subscribers may be async, and the publisher can await
them. `product-form.js:78-86` uses this to measure how long subscribers take:

```js
const startMarker = CartPerformance.createStartingMarker('add:wait-for-subscribers');
publish(PUB_SUB_EVENTS.cartUpdate, { … }).then(() => {
  CartPerformance.measureFromMarker('add:wait-for-subscribers', startMarker);
});
```

There is **no error isolation**: a subscriber that throws rejects the aggregate
promise and the rest may not have run. Keep handlers defensive.

### 6.2 The event registry

`assets/constants.js:3-9` — this is the complete list. Adding an event means
adding a key here, not inventing a string at a call site.

```js
const PUB_SUB_EVENTS = {
  cartUpdate: 'cart-update',
  quantityUpdate: 'quantity-update',
  optionValueSelectionChange: 'option-value-selection-change',
  variantChange: 'variant-change',
  cartError: 'cart-error',
};
```

### 6.3 `cart-update` — the payload convention

Every publisher sends `{ source, cartData, … }`. `source` exists so subscribers
can ignore their own events.

| Publisher                          | Line                               | `source`             | Extra              |
| ---------------------------------- | ---------------------------------- | -------------------- | ------------------ |
| `CartItems.updateQuantity`         | `cart.js:256`                      | `'cart-items'`       | `variantId`        |
| `ProductForm.onSubmitHandler`      | `product-form.js:80`               | `'product-form'`     | `productVariantId` |
| `QuickOrderList.updateMultipleQty` | `quick-order-list.js:358`          | `this.id`            | —                  |
| `QuickAddBulk.updateMultipleQty`   | `quick-add-bulk.js:134`            | `'quick-add'`        | —                  |
| `refreshDawnCartUI`                | `standard-actions-override.js:112` | `'external-refresh'` | —                  |

`cartData` is **always** populated, and this is a hard requirement, not a
convention — `standard-actions-override.js:82-85` spells out why:

> We always fetch `/cart.js` (with `sections=` when we have any) so that
> `cartData` is defined for subscribers. `quick-add-bulk.js` reads
> `event.cartData.items` unconditionally — publishing without `cartData` makes
> it throw.

Subscribers: `CartItems` (`cart.js:38-41`), plus `price-per-item.js` and
`quick-add-bulk.js`.

### 6.4 `cart-error`

Published by `product-form.js:53-58` with `{ source, productVariantId, errors,
message }`. Separate from `cartUpdate` because an error is not a state change —
nothing should re-render.

### 6.5 `quantity-update`

Subscribed by `QuantityInput` (`global.js:232`) to re-run `validateQtyRules()`,
which enables/disables the +/− buttons against `min`/`max`. Those bounds come
from Shopify's variant quantity rules, rendered into the input by Liquid
(`main-cart-items.liquid:275-279`).

### 6.6 The Standard Events layer (`window.StandardEvents`)

A second, distinct mechanism, injected by Shopify's Storefront Renderer rather
than defined here. It carries typed DOM `CustomEvent`s — `CartLinesUpdateEvent`,
`CartViewEvent`, `CartNoteUpdateEvent`, `CartErrorEvent`, `ProductSelectEvent`,
`SearchUpdateEvent`, `CollectionUpdateEvent` — that Shopify apps and pixels
subscribe to.

Every use is guarded, because the bundle may be absent:

```js
const { CartLinesUpdateEvent } = window.StandardEvents || {};
if (!CartLinesUpdateEvent || !variantId) return null; // cart.js:272-273
```

The pattern is _dispatch-with-promise_: the component emits the event carrying
a deferred, mutates, then resolves the deferred with the resulting cart
(`cart.js:271-296`, `product-form.js:148-179`). Subscribers therefore learn
both that an action was attempted and how it turned out.

`window.StandardEvents.createViewEventElement` is a base-class factory that
auto-dispatches `cart:view` from a `view-event-payload` attribute produced by
the `standard_event_data` Liquid filter:

```liquid
view-event-payload="{{ cart | standard_event_data: 'view', context: 'page' | escape }}"
```

— `main-cart-items.liquid:30`. The drawer opts out of auto-dispatch with
`view-event-trigger="manual"` (`snippets/cart-drawer.liquid:79`) and fires it on open
instead (`cart-drawer.js:55`), because a drawer is not "viewed" when it mounts.

**This is not a place to add custom application events.** Use `pubsub.js` for
intra-theme communication.

---

## 7. The custom-element layer

Every behaviour in this theme is a custom element that wraps
server-rendered Liquid. There is no client-side router, no virtual DOM, no
store. The element's job is to attach listeners, call Shopify, and swap HTML
Shopify returned.

### 7.1 Cart

| Element                   | File                       | Owns                                                             |
| ------------------------- | -------------------------- | ---------------------------------------------------------------- |
| `<cart-items>`            | `cart.js:15-349`           | Cart-page line items; `/cart/change.js`; section swaps           |
| `<cart-drawer-items>`     | `cart-drawer.js:125-142`   | Subclass of `CartItems`; overrides only `getSectionsToRender()`  |
| `<cart-remove-button>`    | `cart.js:1-13`             | Delegates to `updateQuantity(index, 0)`                          |
| `<cart-note>`             | `cart.js:351-415`          | Debounced `/cart/update.js` with `{ note }`                      |
| `<cart-drawer>`           | `cart-drawer.js:1-123`     | Drawer open/close, focus trap, `renderContents()`                |
| `<cart-notification>`     | `cart-notification.js`     | Post-add toast; `renderContents()`; `/cart.json` for `cart:view` |
| `<cart-disclosure-modal>` | `cart-disclosure-modal.js` | Per-line product disclosure modal                                |

`CartDrawerItems extends CartItems` and overrides **one** method
(`cart-drawer.js:126-139`). All fetch, error-handling, live-region and
focus-restoration logic is shared. When changing cart mutation behaviour,
change `CartItems`.

### 7.2 Product

| Element                                  | File                                | Owns                                                 |
| ---------------------------------------- | ----------------------------------- | ---------------------------------------------------- |
| `<product-form>`                         | `product-form.js`                   | `/cart/add.js`; submit interception; error display   |
| `<product-info>`                         | `product-info.js`                   | Variant change → `?section_id=` re-render            |
| `<variant-selects>`                      | `global.js:1063-1191`               | Option state; publishes `optionValueSelectionChange` |
| `<pickup-availability>`                  | `pickup-availability.js`            | Per-variant store availability via `?section_id=`    |
| `<product-recommendations>`              | `global.js:1193-1243`               | Lazy `?section_id=` fetch on intersection            |
| `<quantity-input>`                       | `global.js:217-280`                 | +/− buttons; enforces Shopify quantity rules         |
| `<recipient-form>`                       | `recipient-form.js`                 | Gift-card recipient fields                           |
| `<quick-add-modal>` / `<quick-add-bulk>` | `quick-add.js`, `quick-add-bulk.js` | Add-to-cart from a card                              |
| `<quick-order-list>`                     | `quick-order-list.js`               | Bulk `/cart/update.js` grid                          |
| `<bulk-add>`                             | `global.js:1265-1406`               | Base class: request queue + validation               |
| `<volume-pricing>`, `<price-per-item>`   | `price-per-item.js`                 | Quantity-break price display                         |

### 7.3 Search, collection, navigation, media

| Element                                                  | File                                                        | Owns                                                       |
| -------------------------------------------------------- | ----------------------------------------------------------- | ---------------------------------------------------------- |
| `<facet-filters-form>`                                   | `facets.js:1-377`                                           | Filter/sort → `?section_id=`; history; response cache      |
| `<price-range>`, `<facet-remove>`                        | `facets.js:379-442`                                         | Price bounds; active-filter pills                          |
| `<search-form>`                                          | `search-form.js`                                            | Base: input, reset, debounce                               |
| `<predictive-search>`                                    | `predictive-search.js`                                      | Subclass; `routes.predictive_search_url`; combobox a11y    |
| `<main-search>`                                          | `main-search.js`                                            | Subclass; keeps duplicate inputs in sync                   |
| `<menu-drawer>`, `<header-drawer>`                       | `global.js:422-600`                                         | Mobile nav; focus trap                                     |
| `<details-disclosure>`, `<header-menu>`                  | `details-disclosure.js`                                     | Dropdowns                                                  |
| `<modal-dialog>`, `<modal-opener>`, `<bulk-modal>`       | `global.js:602-692`                                         | Modals                                                     |
| `<slider-component>`, `<slideshow-component>`            | `global.js:728-1061`                                        | Carousels                                                  |
| `<deferred-media>`, `<product-model>`, `<media-gallery>` | `global.js:694-726`, `product-model.js`, `media-gallery.js` | Media                                                      |
| `<localization-form>`                                    | `localization-form.js`                                      | Market/language picker UI over `{% form 'localization' %}` |
| `<account-icon>`                                         | `global.js:1245-1263`                                       | Listens for `storefront:signincompleted`                   |

### 7.4 Two conventions

**Guarded definition.** Several files wrap their `customElements.define` in
`if (!customElements.get('x'))` (`product-form.js:1`, `cart.js:351`,
`pickup-availability.js:1`, …). Sections can be included more than once and
their scripts re-executed by the Section Rendering API; defining twice throws.

**Shared global scope.** Theme JS is loaded as classic scripts, not modules.
`subscribe`, `publish`, `debounce`, `fetchConfig`, `trapFocus`,
`PUB_SUB_EVENTS`, `CartPerformance` and the classes themselves are all on one
global scope. `product-form.js:169` relies on this:

```js
const pendingCartDataPromise =
  typeof CartItems !== 'undefined' ? CartItems.fetchCartData() : fetch(`${routes.cart_url}.json`).then((r) => r.json());
```

`cart.js` is conditionally loaded — `main-cart-items.liquid:22-24` skips it
when the merchant uses the drawer, since `snippets/cart-drawer.liquid:11` already loads
it. Hence the `typeof` guard. **Never assume another file's globals exist.**

---

## 8. How to add a feature: the decision tree

Work top to bottom. **Stop at the first "yes."** Escalating past a viable
option because a lower one is more familiar is how the rule erodes.

```
┌─ You need some data, or need to change some state.
│
├─ 1. Is it already on a Liquid object?
│     cart · product · variant · collection · customer · order · shop
│     settings · blog · article · page · request · routes · localization
│
│     Almost always yes. `cart.total_price`, `product.selected_variant`,
│     `customer.orders`, `shop.shipping_policy` are all right there.
│     → Render it in Liquid. Done.
│
│     Need it in JS? Emit it into a data attribute or a
│     <script type="application/json"> and read it from the DOM.
│     See pickup-availability.js:18 (data-root-url) and
│     product-info.js:141-147 (parseJsonScript).
│     Do NOT reconstruct it client-side.
│
├─ 2. Is it merchant-authored structured data → a METAFIELD?
│     Care instructions, spec tables, sizing charts, provenance,
│     ingredient lists, badge copy, per-product FAQs.
│
│     Define the metafield in Admin → Settings → Custom data, then:
│       {{ product.metafields.ebajra.care_instructions.value }}
│     → Render it in Liquid. Done.
│
│     Metafields are the correct answer to "we need a database for this."
│     They are queryable, versioned, editable by the merchant without a
│     deploy, and localisable. A JSON file in assets/ is none of those.
│
├─ 3. Does it MUTATE the cart?
│     → Cart AJAX API (§2). Choose by shape:
│         add a line               → /cart/add.js      (routes.cart_add_url)
│         change one line's qty    → /cart/change.js   (routes.cart_change_url)
│         change many, or a note   → /cart/update.js   (routes.cart_update_url)
│         read the cart            → ${routes.cart_url}.json
│
│     Then request the sections your mutation invalidated (§4.3) and swap
│     them. Do not format prices yourself — ask Shopify to re-render.
│
├─ 4. Does it need a fresh SERVER-RENDERED FRAGMENT?
│     Filtering, sorting, pagination, variant swap, recommendations,
│     predictive search, store availability, lazy-loaded blocks.
│     → Section Rendering API (§4). ?section_id= for a standalone fetch,
│       sections=/sections_url= bundled into a cart mutation.
│
├─ 5. Is it a FORM that writes to Shopify?
│     Account, address, contact, newsletter, comment, localization, password.
│     → {% form %} (§5). Never write the action URL yourself.
│
├─ 6. Is there a SHOPIFY APP that already does it?
│     Reviews, subscriptions, loyalty, wishlists, back-in-stock, bundles,
│     upsells, shipping calculators.
│
│     Install it. Consume its data through metafields, or place its app
│     block in a section. The app talks to its own backend; we talk to
│     Shopify. The boundary is preserved. This is the intended extension
│     point of the platform and it is almost always the right answer for
│     "we need a feature Shopify doesn't have."
│
└─ 7. Still nothing fits?
      → STOP. Write an ADR in docs/decisions/ before writing any code.

      The ADR must state:
        · What the feature needs that Shopify genuinely cannot provide.
          "Genuinely" means you checked 1–6 and can say why each fails.
        · What breaks when the third party is down, slow, or changes
          its response shape. Name the customer-visible symptom.
        · Where it sits in the request path. A script that runs after
          paint and degrades to nothing is a different proposition from
          one the cart depends on.
        · What customer data crosses the boundary, and under what terms.
        · How it will be removed, by whom, when the need ends.
        · What follow:audit change is required to allow it, and how that
          change stays narrow enough to not permit the next one.

      An accepted ADR is the ONLY thing that makes a SHOPIFY-001 exception
      legitimate. A `// eslint-disable`-shaped shortcut is not.
```

### 8.1 Worked example: "add a size guide to product pages"

1. **Liquid object?** No — Shopify has no size-guide primitive.
2. **Metafield?** **Yes.** Define `product.metafields.ebajra.size_guide` as
   rich text or a metaobject reference. Render it in a `<modal-dialog>`
   (`global.js:602`). The merchant edits it per product, in Admin, with no
   deploy. **Stop here.**

### 8.2 Worked example: "show estimated delivery date on the product page"

1. **Liquid object?** Partially. `shop.shipping_policy` exists; a computed
   date does not.
2. **Metafield?** Yes, for a _per-product_ lead time —
   `product.metafields.ebajra.lead_time_days` — which is the merchant's
   knowledge, not a computation.
3. Rendering "in 3–5 business days" from that is presentation, not commerce
   state: it does not affect price, tax, inventory or what the customer is
   charged. Compute it in Liquid where you have the merchant's timezone.
4. If the requirement escalates to _carrier-accurate_ dates keyed to the
   customer's address, that is a shipping-rate calculation → **step 6**,
   a Shopify app. Not a fetch to a carrier API from the theme.

---

## 9. How the rule is enforced

> _"a documented rule with no enforcement is a rule that decays"_
> — `scripts/follow-audit.mjs:16-17`

`npm run follow:audit` runs on every `npm run verify` (`package.json:27`). It
walks `assets`, `sections`, `snippets`, `layout`, `templates`, `config` and
`blocks` (`SCAN_DIRS`, `follow-audit.mjs:57`) and exits **1** if any finding is
severity `error` (`follow-audit.mjs:775-779`).

> **On the line numbers in this section.** `scripts/follow-audit.mjs` is edited
> more often than any other file cited in this document, so the symbol names
> below are the durable reference and the line numbers are a convenience. If
> they disagree, trust the symbol.

Rules are split into two tiers, declared in the `RULES` registry
(`follow-audit.mjs:665-676`) and explained in the file's own header
(`:21-32`):

- **Tier 1 (`scope: 'all'`)** — architecture. Applied to **every** file,
  including upstream Dawn. These define the boundary of the system.
- **Tier 2 (`scope: 'ebajra'`)** — craft. Applied only to `ebajra-*` files and
  the paths listed in `OWNED_FILES` (`follow-audit.mjs:153-156`), so stock Dawn
  does not drown the report. Generated and vendored assets are deliberately not
  named `ebajra-*`, which is what keeps Tier 2 away from minified code.

The three Tier 1 rules are the mechanical form of this document.

### SHOPIFY-001 — No non-Shopify backend host

`ruleNoForeignHosts`, `follow-audit.mjs:235-287`. Scans every line for
`http(s)://` (`URL_RE`, `:233`) and rejects any host not on the allowlist.

`ALLOWED_HOSTS` (`follow-audit.mjs:65-104`) has three categories, and they are
separated by _why_, because the risk profiles are not comparable:

- **First-party Shopify infrastructure** — `shopify.com`, `cdn.shopify.com`,
  `shopifycdn.com`, `fonts.shopifycdn.com`, `myshopify.com`, `shopifysvc.com`,
  `shopifyapps.com`, `shop.app`, `shopifycloud.com`. _These are the backend._
  Allowed unconditionally.
- **Namespace identifiers** — `www.w3.org`, `schema.org`, `www.schema.org`. Not
  network calls; no request is ever made to them.
  `xmlns="http://www.w3.org/2000/svg"` is an opaque string that happens to be
  URL-shaped. Allowed **only** in namespace/`@context` position, enforced by
  `NAMESPACE_CONTEXT` (`follow-audit.mjs:112`).
- **Media embeds** — `www.youtube.com`, `youtube.com`, `youtu.be`,
  `www.youtube-nocookie.com`, `player.vimeo.com`, `vimeo.com`. Allowed **only
  in embed position**, and still an error as a data source.

That third category is the interesting one, and the distinction it draws is the
rule's whole point. The rule is "no non-Shopify **backend**" — nothing outside
Shopify may be a source of truth for commerce data. A YouTube `<iframe>` is not
a backend: it is merchant-authored _content_, chosen in the Theme Editor,
carrying no product, price, cart or customer data. Stock Dawn ships these
embeds in `sections/video.liquid` and `sections/collage.liquid` precisely
because merchants need them.

So the allowance is scoped to position rather than granted outright. A media
host passes only when the line does **not** match `DATA_FETCH`
(`follow-audit.mjs:109` — `fetch(`, `XMLHttpRequest`, `.ajax(`, `axios`,
dynamic `import(`) _and_ it sits in one of:

- an embed attribute — `src`, `href`, `data-video-url`, `content`
  (`EMBED_CONTEXT`, `follow-audit.mjs:107`);
- an `<iframe>`, an `<a>`, or a line mentioning `video_url` / `embed`;
- a section-schema `"default"`, `"placeholder"` or `"info"` value — the sample
  video URL a merchant sees before choosing their own.

**Iframing YouTube is fine. Fetching from YouTube is not**, and the finding
says so explicitly: a media host caught by `DATA_FETCH` reports _"Data fetched
from media host … Embeds are content and are allowed; fetching DATA from a
non-Shopify host is not."_ (`follow-audit.mjs:274-276`).

Widening `ALLOWED_HOSTS` again is an architectural decision, not a build fix.
It needs the ADR in §8, step 7, and the same discipline shown here: name the
position the host is allowed in, and keep it an error everywhere else.

**Current state: 0 findings.**

### SHOPIFY-002 — Use the Liquid `routes` object

`ruleRoutesObject`, `follow-audit.mjs:301-331`. Its docblock (`:289-297`) is
the argument in §3.2, in the source.

Matches string literals shaped like Shopify paths — `/cart`, `/cart/add.js`,
`/checkout`, `/search`, `/account/*`, `/products/`, `/collections/`
(`HARDCODED_ROUTE_RE`, `follow-audit.mjs:298-299`) — but only reports when two
further conditions hold:

- The line does **not** already contain `routes.` (`follow-audit.mjs:306`).
- The literal sits at a request site — `fetch(`, `action=`, `.href`,
  `.action`, `url:`/`url=`, `post(`, `XMLHttpRequest`, `navigate(`
  (`isRequestish`, `follow-audit.mjs:313-314`).

Both narrowings avoid false positives on Liquid comparisons and CSS selectors.
The cost of the second is documented in §3.3: it does not catch
`standard-actions-override.js:92`, where the literal is bound to a variable
first.

**Current state: 0 findings.**

### SHOPIFY-003 — Shopify owns commerce state

`ruleNoClientSideCommerceState`, `follow-audit.mjs:344-363`. Flags
`localStorage`/`sessionStorage` writes whose key contains `cart`, `price`,
`customer`, `checkout`, `inventory`, `variant`, `total` or `discount`
(`COMMERCE_STATE_RE`, `follow-audit.mjs:341-342`).

The boundary is stated in the remediation text the rule attaches to every
finding (`follow-audit.mjs:358-359`):

> Browser storage is acceptable ONLY for pure UI preference — e.g. "is the
> filter drawer open" — never for anything the customer will be charged for.

Note that `facets.js:118`'s `FacetFiltersForm.filterData` is **not** a
violation and is not flagged: it is an in-memory, page-lifetime cache of
_server-rendered HTML responses keyed by their exact request URL_. It is
discarded on navigation and never consulted for a URL that has not been
fetched. That is memoisation, not a second source of truth.

**Current state: 0 findings.**

### Running it

```bash
npm run follow:audit            # human-readable report
npm run follow:audit:json       # machine-readable, for CI
node scripts/follow-audit.mjs --tier=1   # architecture rules only
npm run verify                  # lint:green && follow:audit
```

Exit **0** = clean. Exit **1** = at least one `error`.

---

## Appendix: the shortest possible summary

If you remember one paragraph:

**Liquid runs on Shopify's servers with full market, currency, locale,
customer and inventory context. The client's job is to ask Shopify for HTML
and put it in the page. Every URL comes from `routes.*`. Every price comes from
`| money`. Every mutation goes to a `/cart/*.js` endpoint and comes back with
freshly rendered sections. Nothing is cached that a customer could be charged
for. If you find yourself writing commerce logic in JavaScript, you have taken
a wrong turn several steps back.**

---

### Related

- `CLAUDE.md` — project conventions
- `docs/local-development.md` — running and deploying this theme
- `docs/ui-discipline.md` — the token layer and CSS rules
- `docs/decisions/` — ADRs, including any accepted exception to the rule above
- `scripts/follow-audit.mjs` — the enforcement, in code
