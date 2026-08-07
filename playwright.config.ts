import { defineConfig, devices } from '@playwright/test';

/**
 * Playwright configuration for the eBajra Shopify storefront.
 *
 * IMPORTANT — how this suite reaches the site:
 *
 * A Shopify theme has no standalone local runtime. Liquid is rendered by
 * Shopify's servers. `shopify theme dev` starts a local proxy on
 * http://127.0.0.1:9292 that serves your working copy against a real store.
 * Therefore these tests require that proxy to be running, against a real store.
 *
 *   1. Set your store:   SHOPIFY_FLAG_STORE=your-store.myshopify.com
 *   2. Start the proxy:  npm run dev
 *   3. Run the suite:    npm run test:e2e
 *
 * Tests are tagged so the suite degrades gracefully:
 *   @static  — no storefront needed (asset/CSS/contract checks). Always runs,
 *              once, in the `contract` project.
 *   @live    — needs the dev proxy. Skipped automatically when it is unreachable.
 *              Runs once per viewport project.
 *
 * We deliberately do NOT use Playwright's `webServer` option to auto-start
 * `shopify theme dev`: that command may require interactive authentication on
 * first run, which would hang CI. Starting it is an explicit, human step.
 */

const BASE_URL = process.env.EBAJRA_BASE_URL ?? 'http://127.0.0.1:9292';
const IS_CI = !!process.env.CI;

/** The contract lane owns design-system.spec.ts; no viewport project repeats it. */
const VIEWPORT_LANE = { testIgnore: /design-system\.spec\.ts/ };

export default defineConfig({
  testDir: './tests/e2e',
  outputDir: './test-results',

  /* Storefront responses come from Shopify over the network, so they are
     slower and flakier than a local server. Budget accordingly. */
  timeout: 60_000,
  expect: { timeout: 15_000 },

  fullyParallel: true,
  forbidOnly: IS_CI,
  retries: IS_CI ? 2 : 0,
  workers: IS_CI ? 2 : undefined,

  reporter: IS_CI ? [['github'], ['html', { open: 'never' }], ['list']] : [['html', { open: 'never' }], ['list']],

  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    /* The dev proxy serves a self-signed cert in some CLI versions. */
    ignoreHTTPSErrors: true,
    /* Shopify rate-limits aggressive clients; be a well-behaved one. */
    actionTimeout: 15_000,
  },

  projects: [
    /* ---- Contract lane -----------------------------------------------
       The @static tests in design-system.spec.ts read the design system off
       disk with fs.readFileSync. They have no viewport, no browser and no
       storefront, so running them once per responsive project turns one
       broken contract into six identical failures — and in CI, with
       retries: 2, into eighteen runs of the same read.

       Split by FILE, not by --grep: project-level `grep` overrides the
       command line's, so `--grep @live` would still drag the whole static
       file in. testMatch/testIgnore cannot be overridden that way.         */
    {
      name: 'contract',
      testMatch: /design-system\.spec\.ts/,
    },

    /* ---- Responsive matrix -------------------------------------------
       These viewports are NOT arbitrary. They straddle Dawn's real CSS
       breakpoints (750px and 990px), which is where responsive bugs live:
       one project sits below each breakpoint and one above it.            */
    {
      name: 'mobile-375',
      ...VIEWPORT_LANE,
      /* Two corrections to `...devices['iPhone 13']`, which is all this used
         to be:

         VIEWPORT. That descriptor is 390x664, so the project name, the comment
         above and the diagram in responsive.spec.ts all described a width the
         browser never rendered — and 375-389px, where the iPhone SE and the
         12 mini live, was the one range the matrix never sampled. Pinned to a
         real 375x667 while keeping the descriptor's touch and DPR behaviour.

         ENGINE. The descriptor also carries defaultBrowserType: 'webkit', and
         `npx playwright install` installs Chromium and Firefox by default — so
         this project failed to launch at all ("Executable doesn't exist at
         …webkit…"), taking every @live test at mobile width with it. This
         matrix samples CSS BREAKPOINTS, not rendering engines; the other five
         projects are Chromium, and a sixth on a different engine would be
         comparing two things at once. Cross-engine coverage, if it is wanted,
         belongs in its own deliberate project.                              */
      use: { ...devices['iPhone 13'], browserName: 'chromium', viewport: { width: 375, height: 667 } },
    },
    {
      name: 'mobile-749',
      ...VIEWPORT_LANE,
      /* 1px BELOW the 750px breakpoint — the widest "mobile" layout. */
      use: { ...devices['Desktop Chrome'], viewport: { width: 749, height: 900 }, isMobile: false },
    },
    {
      name: 'tablet-750',
      ...VIEWPORT_LANE,
      /* Exactly AT the 750px breakpoint — the narrowest "tablet" layout. */
      use: { ...devices['Desktop Chrome'], viewport: { width: 750, height: 1024 } },
    },
    {
      name: 'tablet-989',
      ...VIEWPORT_LANE,
      /* 1px BELOW the 990px breakpoint. */
      use: { ...devices['Desktop Chrome'], viewport: { width: 989, height: 1024 } },
    },
    {
      name: 'desktop-1280',
      ...VIEWPORT_LANE,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 900 } },
    },
    {
      name: 'desktop-1920',
      ...VIEWPORT_LANE,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1920, height: 1080 } },
    },
  ],
});
