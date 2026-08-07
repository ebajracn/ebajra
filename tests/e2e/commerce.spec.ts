/**
 * ════════════════════════════════════════════════════════════════════════
 * commerce.spec.ts  —  @live
 * ════════════════════════════════════════════════════════════════════════
 *
 * EVERY FLOW IN THIS FILE IS SERVED BY SHOPIFY. THAT IS THE POINT OF THE FILE.
 *
 * The governing architectural rule for eBajra:
 *
 *     ALL BACKEND FUNCTIONALITY MUST COME FROM SHOPIFY ITSELF.
 *
 * There is no eBajra server, no eBajra database, and no third-party API in the
 * request path. Cart, checkout, customers, inventory, search, pricing and
 * payments are Shopify's responsibility, reached through Liquid objects, the
 * Cart AJAX API, the Section Rendering API and {% form %} tags.
 *
 * So these tests are not really "does add-to-cart work?" — Shopify's cart
 * works. They are "did we accidentally reimplement something Shopify already
 * does?", which is the failure this codebase is actually exposed to. Hence the
 * shape of the assertions: they check WHO answered, not just WHAT rendered.
 *
 *   • add to cart  → a request to a routes-derived /cart/add.js  (Cart AJAX API)
 *   • quantity     → a request to /cart/change.js                (Cart AJAX API)
 *   • variant      → a re-render fetched with ?section_id=       (Section Rendering API)
 *   • search       → a request to routes.predictive_search_url   (Shopify search)
 *   • and a network guard proving nothing else was contacted at all.
 *
 * scripts/follow-audit.mjs enforces the same rule statically over the source.
 * This file enforces it at runtime, which additionally catches hosts injected
 * by an app or by a script at execution time — things a source scan cannot see.
 */

import { test, expect, type Page, type Request } from '@playwright/test';
import {
  acceptCookiesIfPresent,
  BASE_URL,
  describeLive,
  isAllowedHost,
  requireProductUrl,
  SHOPIFY_HOSTS,
} from './helpers/storefront';

/* ══════════════════════════════════════════════════════════════════════
   SHARED HELPERS
   ══════════════════════════════════════════════════════════════════════ */

/** Start recording every request the page makes, in every frame. */
function recordRequests(page: Page): Request[] {
  const requests: Request[] = [];
  page.on('request', (request) => requests.push(request));
  return requests;
}

/**
 * Matches the Cart AJAX API endpoint for a given operation.
 *
 * TWO DELIBERATE LOOSENESSES, both load-bearing:
 *
 * 1. `.js` is OPTIONAL. The Cart AJAX API is documented as /cart/add.js, but
 *    Liquid's `routes.cart_add_url` renders `/cart/add` — the same endpoint,
 *    which returns JSON when asked to (Dawn sends Accept: application/javascript).
 *    Insisting on the `.js` spelling would fail a theme that is doing exactly
 *    the right thing, so we accept both and let the origin + path prefix carry
 *    the proof.
 *
 * 2. Matched on the path SUFFIX, not on equality. On a multi-market or
 *    multi-language store `routes` emits a locale-prefixed path such as
 *    `/en-ca/cart/add`. That prefix is precisely what a hardcoded `/cart/add`
 *    throws away — mutating the cart in the wrong market's currency and
 *    surprising the customer at checkout — so a locale prefix here is a sign
 *    of correctness, not a reason to fail.
 */
const CART_ENDPOINT_PATTERN = (endpoint: string) => new RegExp(`/cart/${endpoint}(?:\\.js)?$`);

function isCartEndpoint(url: string, endpoint: 'add' | 'change' | 'update' | 'clear'): boolean {
  try {
    const parsed = new URL(url);
    return parsed.origin === new URL(BASE_URL).origin && CART_ENDPOINT_PATTERN(endpoint).test(parsed.pathname);
  } catch {
    return false;
  }
}

/** The cart bubble count, or 0 when the bubble is absent (empty cart). */
async function cartCount(page: Page): Promise<number> {
  return page.evaluate(() => {
    const bubble = document.querySelector('.cart-count-bubble');
    if (!bubble) return 0;
    const digits = (bubble.textContent ?? '').replace(/\D+/g, '');
    return digits ? Number(digits) : 0;
  });
}

/** Empty the cart through Shopify's own route, so each test starts level. */
async function clearCart(page: Page): Promise<void> {
  await page.goto('/cart/clear', { waitUntil: 'domcontentloaded' }).catch(() => {});
}

/** Open a product page that can actually be bought, or skip with the reason. */
async function gotoPurchasableProduct(page: Page): Promise<string> {
  const productUrl = await requireProductUrl(page);
  await page.goto(productUrl, { waitUntil: 'domcontentloaded' });
  await acceptCookiesIfPresent(page);

  const addButton = page.locator('button[name="add"]').first();
  await expect(
    addButton,
    'No add-to-cart button on the product page. Dawn renders <button name="add"> inside ' +
      '<product-form>; if it is gone, the buy path is gone.',
  ).toBeVisible();

  const disabled = await addButton.isDisabled();
  test.skip(
    disabled,
    `The first product on this store is sold out or unavailable (${productUrl}). The cart ` +
      'flows need a purchasable product — add one with inventory to the development store.',
  );

  return productUrl;
}

/** Add the current product page's selected variant to the cart. */
async function addCurrentProductToCart(page: Page): Promise<Request> {
  const addRequest = page.waitForRequest((request) => isCartEndpoint(request.url(), 'add'), {
    timeout: 20_000,
  });
  await page.locator('button[name="add"]').first().click();
  return addRequest;
}

/* ══════════════════════════════════════════════════════════════════════
   PRODUCT — variant selection is Shopify re-rendering the section
   ══════════════════════════════════════════════════════════════════════ */

describeLive('product — variant selection (Shopify Section Rendering API)', () => {
  test('choosing a variant updates ?variant= and re-renders the price from Shopify', async ({ page }) => {
    /* WHY THE ASSERTIONS LOOK LIKE THIS
       The price shown for a variant is money formatted by Shopify, in the
       customer's market currency, after its price rules are applied. Computing
       it client-side from a JSON blob is the classic way a theme starts lying
       about money. Dawn does the right thing: it fetches the product URL with
       ?variant=<id>&section_id=<id> and swaps in Shopify's own HTML. So the
       test asserts (a) the canonical URL carries the variant, and (b) a
       section-render request actually happened. */
    const productUrl = await gotoPurchasableProduct(page);

    const picker = page.locator('variant-selects').first();
    test.skip(
      (await picker.count()) === 0,
      `${productUrl} has no variant picker (single-variant product). Add a product with at ` +
        'least two variants to the development store to exercise this flow.',
    );

    const radios = picker.locator('input[type="radio"]');
    const dropdown = picker.getByRole('combobox').first();
    const radioCount = await radios.count();
    const hasDropdown = (await dropdown.count()) > 0;

    test.skip(
      radioCount < 2 && !hasDropdown,
      'Product has only one option value, so there is no second variant to switch to.',
    );

    const urlBefore = new URL(page.url());
    const variantBefore = urlBefore.searchParams.get('variant');

    const priceRegion = page.locator('[id^="price-"]').first();
    const priceBefore = ((await priceRegion.textContent().catch(() => '')) ?? '').trim();

    /* Listen BEFORE interacting — the fetch starts on the same tick as the change.

       The predicate needs BOTH parts. `section_id=` alone would also match the
       lazy section fetches Dawn fires for complementary/recommended products,
       and this test would then pass without a variant ever being re-rendered —
       a false green, which is worse than no test. The option/variant parameter
       is what makes it the variant request specifically. */
    const sectionRender = page.waitForRequest(
      (request) => request.url().includes('section_id=') && /[?&](option_values|variant)=/.test(request.url()),
      { timeout: 20_000 },
    );

    if (radioCount >= 2) {
      /* Pick the first option that is neither already selected nor sold out. */
      let target = radios.nth(1);
      for (let i = 0; i < radioCount; i++) {
        const candidate = radios.nth(i);
        if (!(await candidate.isChecked()) && !(await candidate.isDisabled())) {
          target = candidate;
          break;
        }
      }

      /* Dawn visually hides the radio and exposes its <label> as the control,
         so click what the customer actually clicks. Falling back to a forced
         check() keeps the test working if that markup ever changes. */
      const id = await target.getAttribute('id');
      const label = id ? page.locator(`label[for="${id}"]`).first() : null;
      if (label && (await label.count()) > 0) {
        await label.click();
      } else {
        await target.check({ force: true });
      }
    } else {
      const values = await dropdown
        .locator('option')
        .evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value));
      const currentValue = await dropdown.inputValue();
      const next = values.find((value) => value !== currentValue);
      test.skip(!next, 'Dropdown has a single option value.');
      await dropdown.selectOption(next!);
    }

    const renderRequest = await sectionRender;

    /* (a) Shopify — not the client — produced the new markup. */
    const renderUrl = new URL(renderRequest.url());
    expect(
      renderUrl.pathname + renderUrl.search,
      'The variant change did not request a section re-render. Prices, availability and ' +
        'quantity rules must come back from Shopify (Section Rendering API), never be ' +
        'computed in the browser from a variant JSON blob — client-side money formatting ' +
        'ignores markets, currency rounding and price rules.',
    ).toMatch(/[?&]section_id=/);

    expect(
      renderUrl.origin,
      `The section re-render was fetched from ${renderUrl.origin}. Section rendering is a ` +
        'Shopify storefront feature and must be requested from the storefront origin.',
    ).toBe(new URL(BASE_URL).origin);

    /* (b) The address bar carries the selection, so the page is shareable,
           bookmarkable and correct on reload — all handled by Dawn's history
           update, all still Shopify's canonical ?variant= contract. */
    await expect(
      page,
      'The URL did not gain a ?variant= parameter. Without it, sharing or reloading the ' +
        'page silently resets the customer to the default variant.',
    ).toHaveURL(/[?&]variant=\d+/, { timeout: 15_000 });

    const variantAfter = new URL(page.url()).searchParams.get('variant');
    expect(
      variantAfter,
      `?variant= did not change (before: ${variantBefore ?? 'none'}, after: ${variantAfter}).`,
    ).not.toBe(variantBefore);

    /* (c) The price region survived the swap and still shows money. We do NOT
           assert the number changed: two variants of the same product very
           often cost the same, and a test that demands otherwise fails on
           perfectly correct stores. */
    const priceAfter = ((await priceRegion.textContent()) ?? '').trim();
    expect(
      priceAfter,
      `The price region is empty after the variant change (was "${priceBefore}"). The ` +
        'section re-render replaced it with nothing — check the id/section wiring.',
    ).toMatch(/\d/);
  });
});

/* ══════════════════════════════════════════════════════════════════════
   CART — the Cart AJAX API
   ══════════════════════════════════════════════════════════════════════ */

describeLive('cart — add to cart (Shopify Cart AJAX API)', () => {
  test.beforeEach(async ({ page }) => {
    await clearCart(page);
  });

  test('adding a product POSTs to /cart/add.js, increments the bubble and opens the drawer', async ({ page }) => {
    await gotoPurchasableProduct(page);
    const countBefore = await cartCount(page);

    const addRequest = await addCurrentProductToCart(page);

    /* 1. WHO answered. A routes-derived /cart/add(.js) proves we are using
          Shopify's Cart AJAX API rather than posting somewhere of our own. */
    const requestUrl = new URL(addRequest.url());
    expect(
      requestUrl.pathname,
      `Add-to-cart went to "${requestUrl.pathname}". It must end in /cart/add or /cart/add.js — ` +
        'the Shopify Cart AJAX API, derived from routes.cart_add_url. A different path means ' +
        'the cart is being mutated by something that is not Shopify, which breaks the one ' +
        'rule this architecture has.',
    ).toMatch(/\/cart\/add(?:\.js)?$/);

    expect(
      requestUrl.origin,
      `Add-to-cart went off-origin to ${requestUrl.origin}. The cart lives on the storefront ` +
        'origin; a cross-origin cart endpoint is a custom backend by another name.',
    ).toBe(new URL(BASE_URL).origin);

    expect(
      addRequest.method(),
      'Cart mutations must be POSTs — GET requests are cacheable and retried by proxies.',
    ).toBe('POST');

    const response = await addRequest.response();
    expect(
      response?.status(),
      `Shopify rejected the add-to-cart (HTTP ${response?.status()}). Check the variant is in ` +
        'stock and the form carries a valid id.',
    ).toBeLessThan(400);

    /* 2. The customer-visible consequence: the count went up. */
    await expect
      .poll(() => cartCount(page), {
        message:
          `The cart bubble did not increment (was ${countBefore}). The count is rendered by ` +
          'Shopify via the Section Rendering API after a successful add; if it is stale, the ' +
          'section refresh is missing and the customer cannot tell the click worked.',
        timeout: 15_000,
      })
      .toBeGreaterThan(countBefore);

    /* 3. The drawer opens — feedback, and the fastest route to checkout.
          Some stores configure the cart as a page instead; that is a merchant
          setting, not a defect, so say so rather than fail. */
    const drawer = page.locator('cart-drawer');
    if ((await drawer.count()) === 0) {
      test.info().annotations.push({
        type: 'note',
        description: 'Cart type is not "drawer" on this store; drawer assertion skipped.',
      });
      return;
    }

    await expect(
      page.locator('cart-drawer.active').or(page.locator('#CartDrawer')).first(),
      'The cart drawer did not open after adding. Without it the customer gets no ' +
        'confirmation their click did anything, which is the number one cause of ' +
        'double-adds and abandoned carts.',
    ).toBeVisible({ timeout: 10_000 });
  });
});

describeLive('cart — quantity change (Shopify Cart AJAX API)', () => {
  test('changing a line quantity POSTs to /cart/change.js and updates the totals', async ({ page }) => {
    await clearCart(page);
    await gotoPurchasableProduct(page);
    await addCurrentProductToCart(page);

    await page.goto('/cart', { waitUntil: 'domcontentloaded' });
    await acceptCookiesIfPresent(page);

    /* Scope to the cart page's own <cart-items> element. The cart DRAWER is
       also present in the DOM on this page, and its (hidden) quantity input
       would otherwise be a coin flip for `.first()`. */
    const cartItems = page.locator('cart-items');
    const scope = (await cartItems.count()) > 0 ? cartItems.first() : page.locator('body');

    /* type="number" gives the quantity field an implicit spinbutton role —
       a semantic locator that survives any markup restructuring. */
    const quantity = scope.getByRole('spinbutton').first();
    await expect(
      quantity,
      'No quantity input on the cart page. The cart is empty, or the quantity control ' +
        'is not exposed with an accessible role.',
    ).toBeVisible({ timeout: 15_000 });

    const lineTotal = scope.locator('.cart-item__totals').first();
    const totalBefore = ((await lineTotal.textContent().catch(() => '')) ?? '').trim();
    const quantityBefore = Number(await quantity.inputValue());

    const changeRequest = page.waitForRequest((request) => isCartEndpoint(request.url(), 'change'), {
      timeout: 20_000,
    });

    await scope.locator('button[name="plus"]').first().click();
    const request = await changeRequest;

    /* WHO answered: line quantities are cart state, and cart state is Shopify's.
       Recomputing a line total in JavaScript means two systems believe they own
       the same number, and they WILL disagree — after a discount expires, after
       an inventory change, after a checkout in another tab. */
    expect(
      new URL(request.url()).pathname,
      `Quantity change went to "${new URL(request.url()).pathname}". It must end in ` +
        '/cart/change or /cart/change.js (routes.cart_change_url) so Shopify recalculates ' +
        'the line, the discounts and the totals.',
    ).toMatch(/\/cart\/change(?:\.js)?$/);

    const response = await request.response();
    expect(response?.status(), `Shopify rejected the quantity change (HTTP ${response?.status()})`).toBeLessThan(400);

    await expect
      .poll(async () => Number(await quantity.inputValue()), {
        message: 'The quantity input did not reflect the change after Shopify responded.',
        timeout: 15_000,
      })
      .toBeGreaterThan(quantityBefore);

    /* The money must come back from Shopify's re-render, not from multiplying
       in the browser. If the line total never changes, something is displaying
       a cached number. */
    await expect
      .poll(async () => ((await lineTotal.textContent().catch(() => '')) ?? '').trim(), {
        message:
          `The line total stayed at "${totalBefore}" after the quantity increased. Totals are ` +
          'formatted money from Shopify — re-render the cart section rather than leaving a ' +
          'stale value on screen.',
        timeout: 15_000,
      })
      .not.toBe(totalBefore);
  });
});

/* ══════════════════════════════════════════════════════════════════════
   SEARCH — Shopify's predictive search
   ══════════════════════════════════════════════════════════════════════ */

describeLive('search — predictive search (Shopify search backend)', () => {
  test('typing queries routes.predictive_search_url and renders Shopify results', async ({ page }) => {
    /* Search is a Shopify service: it indexes products, pages, articles and
       collections, understands the store's locale, and respects publication
       scope. Any client-side "search" over a preloaded product list is a
       worse, staler copy of it — and quietly leaks unpublished products. */
    await page.goto('/search', { waitUntil: 'domcontentloaded' });
    await acceptCookiesIfPresent(page);

    const predictive = page.locator('predictive-search').first();
    test.skip(
      (await predictive.count()) === 0,
      'Predictive search is disabled for this store (Theme settings → Search). Enable ' +
        '"Enable search suggestions" to exercise this flow.',
    );

    const searchBox = page.getByRole('searchbox').first();
    await expect(searchBox, 'No search input with role="searchbox" on /search.').toBeVisible();

    /* routes.predictive_search_url renders as /search/suggest (locale-prefixed
       on multi-language stores), and Dawn appends ?q=…&section_id=predictive-search. */
    const suggestRequest = page.waitForRequest((request) => request.url().includes('/search/suggest'), {
      timeout: 20_000,
    });

    /* Type like a person: Dawn debounces, and pasting a whole word can fire a
       single request that arrives before the listener in slower environments. */
    await searchBox.click();
    await searchBox.pressSequentially('a', { delay: 120 });
    await searchBox.pressSequentially('r', { delay: 120 });

    const request = await suggestRequest;
    const url = new URL(request.url());

    expect(
      url.pathname,
      `Predictive search went to "${url.pathname}". It must be the routes.predictive_search_url ` +
        'path (…/search/suggest) so multi-language stores resolve to the right locale and ' +
        "Shopify's index — not a bespoke endpoint or a client-side filter — answers the query.",
    ).toMatch(/\/search\/suggest/);

    expect(
      url.origin,
      `Predictive search went off-origin to ${url.origin}. Search is Shopify's, served from ` +
        'the storefront origin.',
    ).toBe(new URL(BASE_URL).origin);

    /* Shopify returns a rendered section; the theme injects it. Either results
       or an explicit "no results" message is correct — silence is not. */
    const results = page.locator('#predictive-search-results');
    await expect(
      results,
      'Predictive search returned but nothing was rendered into #predictive-search-results. ' +
        'Shopify sends back section HTML; the theme must inject it (and announce it in the ' +
        'live region for screen-reader users).',
    ).toBeVisible({ timeout: 15_000 });

    await expect
      .poll(async () => ((await results.textContent().catch(() => '')) ?? '').trim().length, {
        message: 'The predictive-search results region rendered empty.',
        timeout: 15_000,
      })
      .toBeGreaterThan(0);
  });
});

/* ══════════════════════════════════════════════════════════════════════
   THE NETWORK GUARD
   ══════════════════════════════════════════════════════════════════════ */

describeLive('architecture — network guard', () => {
  test('no page contacts a non-Shopify host', async ({ page }) => {
    /* THIS TEST IS THE ARCHITECTURE, EXECUTED.
       scripts/follow-audit.mjs (SHOPIFY-001) greps the source for foreign
       hosts. That is necessary and not sufficient: it cannot see a host that
       an installed app injects at runtime, a URL assembled from string
       fragments, or a redirect chain. Recording the real request log closes
       that gap.

       Allowed: Shopify's first-party infrastructure and the local dev proxy.
       A development store with apps installed can acknowledge their hosts
       explicitly via EBAJRA_ALLOWED_EXTRA_HOSTS — deliberately, one at a time,
       rather than by weakening the rule. */
    const requests = recordRequests(page);

    const productUrl = await requireProductUrl(page);
    for (const path of ['/', productUrl, '/collections/all', '/cart']) {
      await page.goto(path, { waitUntil: 'domcontentloaded' });
      await acceptCookiesIfPresent(page);
      await page.waitForLoadState('load').catch(() => {});
      /* Third-party beacons often fire late, on idle or on first interaction. */
      await page.mouse.move(10, 10);
      await page.waitForTimeout(1_200);
    }

    const foreign = new Map<string, string>();
    for (const request of requests) {
      const url = request.url();
      if (isAllowedHost(url)) continue;
      const host = new URL(url).hostname;
      if (!foreign.has(host)) foreign.set(host, `${request.method()} ${url.slice(0, 160)}`);
    }

    expect(
      [...foreign.entries()].map(([host, example]) => `${host}  ←  ${example}`),
      'Request(s) to a non-Shopify host. ALL BACKEND FUNCTIONALITY MUST COME FROM SHOPIFY ' +
        `ITSELF — allowed hosts are ${SHOPIFY_HOSTS.join(', ')} plus the local dev proxy. ` +
        'If this is an app the merchant installed, name its host in ' +
        'EBAJRA_ALLOWED_EXTRA_HOSTS so the exception is visible in the repo. If it came from ' +
        'theme code, remove it: data belongs in Liquid objects, the Cart AJAX API, the ' +
        'Section Rendering API, or metafields.',
    ).toEqual([]);
  });

  test('no commerce state is cached in browser storage', async ({ page }) => {
    /* Shopify is the single source of truth for cart, pricing and customer
       data. Caching any of it in localStorage means two systems believe they
       own the same fact; they disagree the moment a discount expires or the
       customer checks out in another tab, and the customer sees a stale total.
       (scripts/follow-audit.mjs SHOPIFY-003 catches the source pattern; this
       catches whatever actually ends up in storage at runtime.) */
    await gotoPurchasableProduct(page);
    await addCurrentProductToCart(page);
    await page.waitForTimeout(1_000);

    const suspicious = await page.evaluate(() => {
      const pattern = /cart|price|customer|checkout|inventory|variant|total|discount/i;
      const findings: string[] = [];

      for (const storage of [localStorage, sessionStorage] as Storage[]) {
        const label = storage === localStorage ? 'localStorage' : 'sessionStorage';
        for (let i = 0; i < storage.length; i++) {
          const key = storage.key(i);
          if (!key) continue;
          const value = storage.getItem(key) ?? '';
          if (pattern.test(key) || pattern.test(value.slice(0, 200))) {
            findings.push(`${label}["${key}"] = ${value.slice(0, 80)}`);
          }
        }
      }
      return findings;
    });

    /* Shopify's own scripts legitimately use storage for analytics/consent, so
       only flag keys that are not theirs. */
    const ourFindings = suspicious.filter(
      (entry) => !/^(local|session)Storage\["(_shopify|shopify|_s|_y|__st|keep_alive|cart_currency)/i.test(entry),
    );

    expect(
      ourFindings,
      'Commerce state found in browser storage. Read it from Shopify on demand instead ' +
        '(routes.cart_url + ".js", or a section re-render). Browser storage is acceptable ' +
        'only for pure UI preference — "is the filter drawer open" — never for anything a ' +
        'customer will be charged for.',
    ).toEqual([]);
  });
});
