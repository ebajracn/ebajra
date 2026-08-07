/**
 * ════════════════════════════════════════════════════════════════════════
 * Storefront helpers — reaching (or gracefully not reaching) the theme.
 * ════════════════════════════════════════════════════════════════════════
 *
 * A Shopify theme has no standalone local runtime. Liquid is rendered by
 * Shopify's servers, so every browser-driven test in this suite needs the
 * `shopify theme dev` proxy to be running. That proxy is an explicit human
 * step (see playwright.config.ts for why we do not auto-start it), which
 * means "not running" is a normal, frequent state.
 *
 * The dangerous failure mode here is NOT a red suite. It is a GREEN suite
 * that tested nothing: a developer starts no proxy, every @live test skips
 * quietly, the terminal prints a wall of grey dots, and a broken cart ships.
 * So the skip path in this file is deliberately loud — a banner on stderr
 * plus a multi-line skip reason attached to every skipped test.
 *
 * Tagging contract (matches playwright.config.ts):
 *   @static — pure file/contract checks. No storefront. Always runs.
 *   @live   — needs the proxy. Self-skips when it is unreachable.
 */

import { test, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

/* Keep this default in lockstep with playwright.config.ts. */
export const BASE_URL = process.env.EBAJRA_BASE_URL ?? 'http://127.0.0.1:9292';

export const LIVE_TAG = '@live';
export const STATIC_TAG = '@static';

/**
 * The probe must be much shorter than the test timeout. If the proxy is down
 * the OS refuses the connection in milliseconds; a long timeout only ever
 * punishes the "everything is fine" path.
 */
const PROBE_TIMEOUT_MS = 5_000;

/* ══════════════════════════════════════════════════════════════════════
   ONLINE PROBE
   ══════════════════════════════════════════════════════════════════════ */

export type StorefrontStatus = {
  online: boolean;
  /** Human-readable explanation, used verbatim in the skip reason. */
  reason: string;
  /** True when the store answered but sent us to its password page. */
  passwordProtected?: boolean;
  status?: number;
};

let probeInFlight: Promise<StorefrontStatus> | null = null;
let bannerPrinted = false;

/**
 * Probe the base URL exactly once per worker process and memoise the result.
 *
 * Memoisation matters: `fullyParallel: true` means dozens of tests ask this
 * question, and hammering the dev proxy with probes is both slow and rude to
 * Shopify's rate limiter.
 */
export function storefrontStatus(): Promise<StorefrontStatus> {
  probeInFlight ??= probeStorefront();
  return probeInFlight;
}

async function probeStorefront(): Promise<StorefrontStatus> {
  if (process.env.EBAJRA_SKIP_LIVE === '1') {
    return {
      online: false,
      reason: 'EBAJRA_SKIP_LIVE=1 is set, so live tests were skipped on purpose.',
    };
  }

  try {
    const res = await fetch(BASE_URL, {
      redirect: 'follow',
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      headers: { 'user-agent': 'ebajra-playwright-probe' },
    });

    /* Read (and discard) the body so the socket is released, and so we can
       recognise the password page by its form rather than only by its URL. */
    const body = await res.text().catch(() => '');

    const landedOn = safeUrl(res.url) ?? safeUrl(BASE_URL);

    /* A bare <input name="password"> is NOT evidence of a locked storefront.
       Dawn renders a customer login form on /account/login, a store can
       redirect its root there, and plenty of themes put one in a footer or a
       modal — all of which put that input in the first 20 KB of a perfectly
       healthy page. Treating that as "password protected" sends the developer
       to a Preferences toggle that is already off, skips all 26 @live tests,
       and under EBAJRA_REQUIRE_LIVE=1 fails CI with the wrong diagnosis.

       So the claim needs corroboration that only the real password page can
       supply: Shopify serves it at /password, behind a 401/403, with a form
       that POSTs back to /password. Anything less falls through to the normal
       reachable/unreachable result. */
    const passwordFormAction = /<form[^>]+action\s*=\s*["'][^"']*\/password["']/i.test(body.slice(0, 20_000));
    const passwordProtected =
      (landedOn?.pathname ?? '').includes('/password') ||
      res.status === 401 ||
      res.status === 403 ||
      passwordFormAction;

    if (passwordProtected) {
      return {
        online: false,
        passwordProtected: true,
        status: res.status,
        reason:
          `The store answered with HTTP ${res.status} at ${landedOn?.pathname ?? '/'} and it is ` +
          'its PASSWORD page. The theme is behind a storefront password, so no real page ' +
          'can be tested.',
      };
    }

    if (res.status >= 500) {
      return {
        online: false,
        status: res.status,
        reason: `The dev proxy answered with HTTP ${res.status}. It is running but not serving the theme.`,
      };
    }

    return { online: true, status: res.status, reason: `Reachable (HTTP ${res.status}).` };
  } catch (error) {
    return { online: false, reason: describeFetchFailure(error) };
  }
}

function safeUrl(value: string | undefined): URL | null {
  try {
    return value ? new URL(value) : null;
  } catch {
    return null;
  }
}

function describeFetchFailure(error: unknown): string {
  const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  if (/timeout|abort/i.test(message)) {
    return `No response within ${PROBE_TIMEOUT_MS}ms (${message}).`;
  }
  if (/ECONNREFUSED|fetch failed/i.test(message)) {
    return `Connection refused — nothing is listening on ${BASE_URL} (${message}).`;
  }
  return message;
}

/**
 * The loud part. A skip reason that a tired developer cannot misread as
 * "everything passed".
 */
function offlineMessage(status: StorefrontStatus): string {
  const lines = [
    '',
    '══════════════════════════════════════════════════════════════════════',
    '  ⚠  @live TESTS SKIPPED — NOTHING WAS VERIFIED IN THE BROWSER',
    '══════════════════════════════════════════════════════════════════════',
    `  Target : ${BASE_URL}`,
    `  Reason : ${status.reason}`,
    '',
    '  A Shopify theme cannot run locally on its own — Liquid is rendered by',
    '  Shopify. These tests need the dev proxy pointed at a real store:',
    '',
    '      1)  export SHOPIFY_FLAG_STORE=your-store.myshopify.com',
    '      2)  npm run dev            # starts shopify theme dev on :9292',
    '      3)  npm run test:e2e       # in a second terminal',
    '',
    '  Other knobs:',
    '      EBAJRA_BASE_URL=<url>      point the suite at a different proxy',
    '      EBAJRA_SKIP_LIVE=1         skip these deliberately (static only)',
    '      EBAJRA_REQUIRE_LIVE=1      FAIL instead of skip when unreachable',
    '                                 (use this in CI — a green run that',
    '                                  skipped the storefront proves nothing)',
  ];

  if (status.passwordProtected) {
    lines.push(
      '',
      '  This store is password-protected. Remove the storefront password in',
      '  Online Store → Preferences, or run against a development store.',
    );
  }

  lines.push('══════════════════════════════════════════════════════════════════════', '');
  return lines.join('\n');
}

/**
 * Skip the current test when the storefront is unreachable.
 *
 * Call from a `beforeEach` (or use `describeLive`, which wires it up for you).
 * Playwright allows `test.skip(condition, reason)` inside hooks, and the reason
 * is surfaced in the list reporter, the HTML report and the JSON output.
 */
export async function skipIfOffline(): Promise<StorefrontStatus> {
  const status = await storefrontStatus();
  if (status.online) return status;

  const message = offlineMessage(status);

  /* The full skip reason is attached to EVERY skipped test (it shows in the
     HTML report, the JSON output and the trace), so the signal is never lost.
     The terminal banner is printed once, by the first worker only: repeated
     twelve times it becomes wallpaper, which is the same as being invisible. */
  if (!bannerPrinted) {
    bannerPrinted = true;
    let workerIndex = 0;
    try {
      workerIndex = test.info().workerIndex;
    } catch {
      /* Called outside a test/hook — print it. */
    }
    if (workerIndex === 0) process.stderr.write(message);
  }

  /* CI opt-in: turn "skipped" into "failed", because in CI an unverified
     storefront is a hole in the signal, not a convenience. */
  if (process.env.EBAJRA_REQUIRE_LIVE === '1') {
    throw new Error(`EBAJRA_REQUIRE_LIVE=1 but the storefront is unreachable.${message}`);
  }

  test.skip(true, message);
  return status;
}

/**
 * Declare a suite that needs the storefront. Adds the @live tag (so
 * `--grep-invert @live` works) and self-skips when the proxy is down.
 */
export function describeLive(title: string, body: () => void): void {
  test.describe(title, { tag: [LIVE_TAG] }, () => {
    test.beforeEach(async () => {
      await skipIfOffline();
    });
    body();
  });
}

/**
 * Declare a suite that touches no network at all.
 *
 * Use this instead of `test.describe(title, { tag: [STATIC_TAG] }, …)`. There
 * has to be exactly one way to declare a static suite: hand-written tags are
 * forgettable, and a suite that loses its @static tag simply stops being
 * selected by the static lane — no error, no failure, just silence.
 */
export function describeStatic(title: string, body: () => void): void {
  test.describe(title, { tag: [STATIC_TAG] }, body);
}

/* ══════════════════════════════════════════════════════════════════════
   NAVIGATION HELPERS
   ══════════════════════════════════════════════════════════════════════ */

/**
 * The markers sections/ebajra-styleguide.liquid renders. Tests locate the page
 * and its panels through these and nothing else, so the styleguide's internal
 * markup can be restructured freely without touching this suite.
 */
export const STYLEGUIDE_ROOT_TESTID = 'ebajra-styleguide';
export const PANEL_TESTID_PREFIX = 'ebajra-panel-';
export const PANEL_SELECTOR = `[data-testid^="${PANEL_TESTID_PREFIX}"]`;

/**
 * Where the styleguide lives.
 *
 * It is a real page in the real store — that is the whole point, since a
 * styleguide rendered by a separate build proves nothing about the CSS the
 * storefront ships. Its URL is therefore store data: a page created in the
 * admin with the `styleguide` template (templates/page.styleguide.json).
 *
 * Because we cannot know that page's handle, discovery walks three tiers,
 * cheapest first, and remembers the winner for the rest of the worker's life:
 *
 *   1. EBAJRA_STYLEGUIDE_PATH, if the developer told us.
 *   2. The handles anyone would plausibly have used, both directly and with
 *      ?view=styleguide (Shopify's alternate-template syntax, which renders
 *      the styleguide on ANY existing page without creating one).
 *   3. Real page handles read from Shopify's own generated sitemap, each with
 *      ?view=styleguide. This is what makes the suite work on a store nobody
 *      prepared for it.
 */
const LIKELY_HANDLES = ['styleguide', 'ebajra-styleguide', 'style-guide', 'design-system'];

let resolvedStyleguidePath: string | null | undefined;
let attemptedCandidates: string[] = [];

/**
 * Navigate to the styleguide, discovering its URL on first use.
 *
 * If nothing renders a styleguide, the test SKIPS with instructions. A missing
 * page is an authoring/environment gap rather than a regression in the
 * behaviour under test, and reporting it as a cryptic 404 assertion would send
 * the reader chasing the wrong thing entirely.
 */
export async function gotoStyleguide(page: Page): Promise<string> {
  if (resolvedStyleguidePath === undefined) {
    resolvedStyleguidePath = await discoverStyleguidePath(page);
  }

  if (!resolvedStyleguidePath) {
    test.skip(
      true,
      [
        '',
        '  ⚠  STYLEGUIDE PAGE NOT FOUND — the design-system UI tests could not run,',
        '     so the primitives were NOT verified in a browser on this run.',
        '',
        `  Tried: ${attemptedCandidates.join(', ') || '(nothing)'}`,
        `  A page qualifies when its HTML contains data-testid="${STYLEGUIDE_ROOT_TESTID}".`,
        '',
        '  Fix (one minute, in the Shopify admin):',
        '     Online Store → Pages → Add page → title "Styleguide" →',
        '     Theme template: "styleguide"  (templates/page.styleguide.json)',
        '',
        '  Or point the suite straight at it:',
        '     EBAJRA_STYLEGUIDE_PATH=/pages/<handle> npm run test:e2e',
        '',
      ].join('\n'),
    );
  }

  await page.goto(resolvedStyleguidePath!, { waitUntil: 'domcontentloaded' });
  await acceptCookiesIfPresent(page);
  await page.waitForLoadState('load').catch(() => {});
  return resolvedStyleguidePath!;
}

async function discoverStyleguidePath(page: Page): Promise<string | null> {
  const candidates: string[] = [];
  if (process.env.EBAJRA_STYLEGUIDE_PATH) candidates.push(process.env.EBAJRA_STYLEGUIDE_PATH);
  for (const handle of LIKELY_HANDLES) candidates.push(`/pages/${handle}`);
  for (const handle of LIKELY_HANDLES) candidates.push(`/pages/${handle}?view=styleguide`);
  for (const handle of await sitemapPageHandles(page)) candidates.push(`/pages/${handle}?view=styleguide`);

  attemptedCandidates = candidates;

  for (const candidate of candidates) {
    /* Probe with a plain HTTP request rather than a full page load: no images,
       no scripts, no fonts. Discovery costs one round trip per candidate
       instead of one page render. */
    const html = await fetchText(page, candidate);
    if (html?.includes(`data-testid="${STYLEGUIDE_ROOT_TESTID}"`)) return candidate;
  }
  return null;
}

async function fetchText(page: Page, path: string): Promise<string | null> {
  try {
    const response = await page.request.get(new URL(path, BASE_URL).toString(), { timeout: 15_000 });
    /* A 200 is not proof: Shopify serves a themed 404 body, and some stores
       redirect an unknown handle to the home page. The caller checks content. */
    if (!response.ok()) return null;
    return await response.text();
  } catch {
    return null;
  }
}

/** Page handles from Shopify's own generated sitemap. Capped — this is a probe. */
async function sitemapPageHandles(page: Page): Promise<string[]> {
  const xml = await fetchText(page, '/sitemap_pages_1.xml');
  if (!xml) return [];

  const handles: string[] = [];
  for (const match of xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)) {
    try {
      const { pathname } = new URL(match[1]);
      const handle = pathname.split('/pages/')[1];
      if (handle && !handles.includes(handle)) handles.push(handle);
    } catch {
      /* Malformed entry — ignore. */
    }
    if (handles.length >= 5) break;
  }
  return handles;
}

/**
 * Dismiss a consent banner if one is showing.
 *
 * Shopify's own privacy banner (#shopify-pc__banner) is injected by the
 * platform on stores that enable it, and it overlays the header — which
 * silently breaks header/nav assertions and pollutes overflow measurements.
 * Never throws: on most dev stores there is no banner at all.
 */
export async function acceptCookiesIfPresent(page: Page): Promise<boolean> {
  const acceptButton = page
    .locator('#shopify-pc__banner__btn-accept')
    .or(page.getByRole('button', { name: /^(accept|accept all|allow all|i agree|got it|ok)$/i }))
    .first();

  try {
    if (await acceptButton.isVisible({ timeout: 1_500 })) {
      await acceptButton.click({ timeout: 3_000 });
      await page.waitForTimeout(250);
      return true;
    }
  } catch {
    /* No banner, or it vanished on its own. Either way there is nothing to do. */
  }
  return false;
}

let cachedProductUrl: string | null | undefined;

/**
 * Find a real product URL on whatever store the proxy is pointed at.
 *
 * Product handles are store data, not theme code, so they cannot be hardcoded.
 * `/collections/all` is a Shopify-generated collection that exists on every
 * store, which makes it the reliable place to pick one up.
 *
 * Returns null when the store has no products — callers should skip with a
 * clear message rather than fail, since an empty store is an environment
 * problem and not a theme defect.
 */
export async function getFirstProductUrl(page: Page): Promise<string | null> {
  if (cachedProductUrl !== undefined) return cachedProductUrl;

  for (const listing of ['/collections/all', '/']) {
    try {
      const response = await page.goto(listing, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      if (!response || response.status() >= 400) continue;
      await acceptCookiesIfPresent(page);

      /* An attribute selector, not a descendant chain: it survives any amount
         of card/grid restructuring, which is exactly what we want here. */
      const href = await page
        .locator('a[href*="/products/"]')
        .first()
        .getAttribute('href', { timeout: 10_000 })
        .catch(() => null);

      if (!href) continue;

      /* Strip the query string. Collection cards often link with tracking or
         a preselected ?variant=, and the variant tests need a clean start. */
      const url = new URL(href, BASE_URL);
      cachedProductUrl = url.pathname;
      return cachedProductUrl;
    } catch {
      /* Try the next listing. */
    }
  }

  cachedProductUrl = null;
  return null;
}

/** Skip loudly when the store under test has no products to exercise. */
export async function requireProductUrl(page: Page): Promise<string> {
  const url = await getFirstProductUrl(page);
  if (!url) {
    test.skip(
      true,
      'No product found on this store (checked /collections/all and /). ' +
        'Commerce flows are Shopify-native and need at least one purchasable ' +
        'product — add one to the development store, then re-run.',
    );
  }
  return url!;
}

/* ══════════════════════════════════════════════════════════════════════
   ARCHITECTURE: WHO IS ALLOWED TO ANSWER A REQUEST
   ══════════════════════════════════════════════════════════════════════
   The governing rule is that all backend functionality comes from Shopify.
   scripts/follow-audit.mjs enforces that statically (SHOPIFY-001); the
   network guard in commerce.spec.ts enforces it at runtime, which also
   catches hosts injected by apps or by a third-party script at runtime —
   things a source scan can never see.
   ══════════════════════════════════════════════════════════════════════ */

/** First-party Shopify infrastructure. These ARE the backend. */
export const SHOPIFY_HOSTS = [
  'shopify.com',
  'shopifycdn.com',
  'myshopify.com',
  'shopifysvc.com',
  'shop.app',
  /* Also first-party, and blessed by scripts/follow-audit.mjs — kept in sync
     with ALLOWED_HOSTS.shopify there. */
  'shopifycloud.com',
  'shopifyapps.com',
];

/** The dev proxy itself. */
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]', safeUrl(BASE_URL)?.hostname ?? '']);

/**
 * Escape hatch for a development store that has apps installed. An app's
 * host must be named explicitly — the point is that adding one is a visible,
 * deliberate act, not something that slips in unnoticed.
 */
const EXTRA_HOSTS = (process.env.EBAJRA_ALLOWED_EXTRA_HOSTS ?? '')
  .split(',')
  .map((h) => h.trim().toLowerCase())
  .filter(Boolean);

export function isAllowedHost(requestUrl: string): boolean {
  const url = safeUrl(requestUrl);
  if (!url) return true; // data:, blob:, about: — never leaves the browser.
  if (!/^https?:$/.test(url.protocol)) return true;

  const host = url.hostname.toLowerCase();
  if (LOCAL_HOSTS.has(host)) return true;

  const matches = (list: string[]) => list.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));

  return matches(SHOPIFY_HOSTS) || matches(EXTRA_HOSTS);
}

/* ══════════════════════════════════════════════════════════════════════
   REPO FILES (for @static contract tests)
   ══════════════════════════════════════════════════════════════════════ */

/**
 * Locate the repo root by walking up for a known landmark.
 *
 * Deliberately not derived from import.meta.url or __dirname: which of those
 * exists depends on whether Playwright transpiles this file to ESM or CJS,
 * and that has changed between releases. A landmark search works in both.
 */
export function repoRoot(): string {
  const landmarks = ['playwright.config.ts', 'snippets/ebajra-tokens.liquid'];
  let dir = process.cwd();

  for (let depth = 0; depth < 10; depth++) {
    if (landmarks.some((l) => fs.existsSync(path.join(dir, l)))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return process.cwd();
}

/**
 * Repo-relative paths of the files directly inside `dir` whose BASENAME matches
 * `pattern`, sorted so failure messages are stable between runs.
 *
 * Contract tests glob rather than name files: a rule that is only applied to
 * the two stylesheets someone remembered to list is not a theme-wide rule, and
 * the next assets/ebajra-*.css would ship unchecked without anything saying so.
 */
export function listThemeFiles(dir: string, pattern: RegExp): string[] {
  let entries: string[];
  try {
    entries = fs.readdirSync(path.join(repoRoot(), dir));
  } catch {
    return [];
  }
  return entries
    .filter((name) => pattern.test(name))
    .sort()
    .map((name) => `${dir}/${name}`);
}

/** Read a repo-relative file, or null when it does not exist. */
export function readThemeFile(relativePath: string): string | null {
  const absolute = path.join(repoRoot(), relativePath);
  try {
    return fs.readFileSync(absolute, 'utf8');
  } catch {
    return null;
  }
}

export function themeFilePath(relativePath: string): string {
  return path.join(repoRoot(), relativePath);
}
