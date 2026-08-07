/**
 * ════════════════════════════════════════════════════════════════════════
 * responsive.spec.ts  —  @live, runs in EVERY viewport project
 * ════════════════════════════════════════════════════════════════════════
 *
 * playwright.config.ts defines six viewport projects that are not arbitrary:
 *
 *     mobile-375   mobile-749 │ tablet-750   tablet-989 │ desktop-1280  desktop-1920
 *                    ↑ 750px breakpoint ↑        ↑ 990px breakpoint ↑
 *
 * One project sits one pixel BELOW each of Dawn's two real breakpoints and one
 * sits exactly AT it. Responsive bugs live at those edges — a rule that fires
 * one pixel early, a grid that has two columns of room but three columns of
 * content — and a device-name matrix (phone/tablet/laptop) samples the middle
 * of each range and misses all of them.
 *
 * Every test in this file therefore runs six times, and the failure message
 * always names the viewport, because "the header is broken" and "the header is
 * broken at exactly 989px" are different bug reports.
 */

import { test, expect, type Page } from '@playwright/test';
import { acceptCookiesIfPresent, describeLive, getFirstProductUrl, gotoStyleguide } from './helpers/storefront';

/** Dawn's real breakpoint: below this the nav collapses into a drawer. */
const NAV_BREAKPOINT = 990;

/** --ebajra-text-size-2xs (1.1rem). Reserved for legal fine print only. */
const FINE_PRINT_FONT_PX = 11;
/** The floor for anything a customer is expected to read. */
const MIN_FONT_PX = 12;

/**
 * Stock-Dawn selectors that ship below 12px on mobile.
 *
 * Measured, not assumed: base.css `.caption`/`.caption-with-letter-spacing` are
 * 1rem (=10px) until the 750px breakpoint, `.cart-count-bubble` is 0.9rem, and
 * component-price.css `.unit-price` is 1.1rem. They are upstream code we did
 * not write and do not intend to fork, so they are acknowledged here BY NAME
 * rather than the whole check being softened into uselessness — anything new
 * that dips below the floor still fails.
 */
const KNOWN_SMALL_TEXT_UPSTREAM = ['caption', 'caption-with-letter-spacing', 'cart-count-bubble', 'unit-price'];

/**
 * eBajra-authored selectors that are allowed down to FINE_PRINT_FONT_PX, each
 * one a decision rather than an oversight.
 *
 * Anything below 11px still fails, and anything eBajra-authored that is not on
 * this list still fails at 12px — the exemption is per class, by name, so it
 * shows up in review instead of quietly widening.
 *
 *   .ebajra-badge--sm    assets/ebajra-primitives.css sets
 *       --ebajra-text-size-2xs (1.1rem = 11px). A badge is a one- or two-word
 *       label attached to the thing it describes, never the content itself, and
 *       the small size only exists for dense contexts (a card corner, a table
 *       cell) where a 12px badge crowds out what it annotates.
 *
 *   .ebajra-sg-type      the styleguide's type SPECIMEN. It renders one line at
 *       every size in the scale, including the 11px fine-print token — showing
 *       the scale is the panel's entire job, so flagging it would be flagging
 *       the documentation for documenting.
 */
const KNOWN_SMALL_TEXT_EBAJRA = ['ebajra-badge--sm', 'ebajra-sg-type'];

/**
 * The surfaces a customer actually walks through. Product and styleguide get
 * their own tests below because their URLs are discovered at run time — a
 * product handle is store data, not theme code.
 */
const PAGES: { name: string; path: string }[] = [
  { name: 'home', path: '/' },
  { name: 'collection', path: '/collections/all' },
  { name: 'cart', path: '/cart' },
];

/** Load a page and give lazy content a bounded chance to arrive. */
async function visit(page: Page, path: string): Promise<void> {
  await page.goto(path, { waitUntil: 'domcontentloaded' });
  await acceptCookiesIfPresent(page);
  await page.waitForLoadState('load').catch(() => {});
  /* Web fonts change metrics, and metrics change overflow — measuring before
     they swap in tests a layout the customer never sees. (Resolve to a boolean:
     FontFaceSet itself is not serialisable across the bridge.) */
  await page.evaluate(() => document.fonts?.ready.then(() => true) ?? true).catch(() => {});
}

/**
 * Scroll the whole page once, then return to the top.
 *
 * Dawn lazy-loads sections and images below the fold. Measuring overflow
 * without doing this tests only the hero — and the sections that overflow are
 * usually the ones with a carousel or a full-bleed image further down.
 */
async function scrollThrough(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const step = window.innerHeight;
    const limit = Math.min(document.body.scrollHeight, step * 12);
    for (let y = 0; y < limit; y += step) {
      window.scrollTo(0, y);
      await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 40)));
    }
    window.scrollTo(0, 0);
    await new Promise((resolve) => setTimeout(resolve, 100));
  });
}

/**
 * Assert nothing sticks out sideways, and name the culprit when it does.
 *
 * Horizontal overflow on a phone is the single most common responsive defect
 * and one of the most damaging: the whole page pans, taps land off-target, and
 * position:fixed elements detach from the viewport. `scrollWidth <= clientWidth`
 * is the honest measurement; +1 absorbs sub-pixel layout rounding.
 */
async function expectNoHorizontalOverflow(page: Page, label: string): Promise<void> {
  const result = await page.evaluate(() => {
    const doc = document.documentElement;
    const scrollWidth = Math.max(doc.scrollWidth, document.body.scrollWidth);
    const clientWidth = doc.clientWidth;

    /* When it overflows, find who did it — a bare number sends the reader
       hunting through a 40-section page by hand. */
    const culprits: string[] = [];
    if (scrollWidth > clientWidth + 1) {
      for (const el of Array.from(document.body.querySelectorAll('*')).slice(0, 4000)) {
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        if (rect.right <= clientWidth + 1 && rect.left >= -1) continue;

        /* An element inside its own horizontal scroller is fine by design. */
        let scrollable = false;
        let parent: HTMLElement | null = el.parentElement;
        while (parent) {
          const overflowX = getComputedStyle(parent).overflowX;
          if (overflowX === 'auto' || overflowX === 'scroll' || overflowX === 'hidden') {
            scrollable = true;
            break;
          }
          parent = parent.parentElement;
        }
        if (scrollable) continue;

        const classes = String((el as HTMLElement).className ?? '')
          .trim()
          .split(/\s+/)
          .slice(0, 3)
          .join('.');
        culprits.push(
          `<${el.tagName.toLowerCase()}${classes ? `.${classes}` : ''}> ` +
            `left=${rect.left.toFixed(0)} right=${rect.right.toFixed(0)}`,
        );
        if (culprits.length >= 5) break;
      }
    }

    return { scrollWidth, clientWidth, culprits };
  });

  expect(
    result.scrollWidth,
    `${label} overflows horizontally: scrollWidth ${result.scrollWidth}px > clientWidth ` +
      `${result.clientWidth}px (${result.scrollWidth - result.clientWidth}px too wide). ` +
      `Likely culprits: ${
        result.culprits.length
          ? result.culprits.join(' | ')
          : 'none identified — ' +
            'check for a negative margin, a 100vw element inside a padded container, or an unbroken string'
      }.`,
  ).toBeLessThanOrEqual(result.clientWidth + 1);
}

/* ══════════════════════════════════════════════════════════════════════
   OVERFLOW — the same assertion, on every surface, at every breakpoint
   ══════════════════════════════════════════════════════════════════════ */

describeLive('responsive — no horizontal overflow', () => {
  for (const target of PAGES) {
    test(`${target.name} fits the viewport`, async ({ page }, testInfo) => {
      await visit(page, target.path);
      await scrollThrough(page);
      await expectNoHorizontalOverflow(page, `${target.name} @ ${testInfo.project.name}`);
    });
  }

  test('product fits the viewport', async ({ page }, testInfo) => {
    const productUrl = await getFirstProductUrl(page);
    test.skip(
      !productUrl,
      'No product on this store (checked /collections/all and /). Add one to the ' +
        'development store so the product template can be measured.',
    );

    await visit(page, productUrl!);
    await scrollThrough(page);
    await expectNoHorizontalOverflow(page, `product @ ${testInfo.project.name}`);
  });

  test('styleguide fits the viewport', async ({ page }, testInfo) => {
    /* The styleguide is the widest content in the theme — every primitive,
       every variant, side by side. If anything overflows, it overflows here first. */
    await gotoStyleguide(page);
    await scrollThrough(page);
    await expectNoHorizontalOverflow(page, `styleguide @ ${testInfo.project.name}`);
  });
});

/* ══════════════════════════════════════════════════════════════════════
   NAVIGATION — the 990px switch
   ══════════════════════════════════════════════════════════════════════ */

describeLive('responsive — header navigation', () => {
  test('the nav switches between drawer and inline menu at 990px', async ({ page }, testInfo) => {
    /* Below 990px Dawn collapses the menu into <header-drawer>; at or above it
       renders nav.header__inline-menu. These two element/landmark selectors are
       the stable contract in Dawn's header — deliberately not a descendant
       chain through .header__inline .list-menu li, which restructures often.

       The failure this catches is the expensive one: BOTH visible (duplicate
       nav, duplicate tab stops, two "Menu" landmarks for a screen reader) or
       NEITHER visible (no navigation at all at some width). */
    await visit(page, '/');

    const width = page.viewportSize()?.width ?? 0;
    expect(width, 'Viewport width unavailable').toBeGreaterThan(0);

    const drawerToggle = page.locator('header-drawer');
    const inlineMenu = page.locator('nav.header__inline-menu');

    /* Dawn offers a "drawer on desktop" setting. When the merchant picks it,
       there is no inline menu at any width and the assertion below is not the
       theme's contract — say so instead of failing on a configuration choice. */
    const desktopDrawerMode = await page.locator('.header.drawer-menu').count();
    const hasInlineMenuMarkup = await inlineMenu.count();

    if (desktopDrawerMode > 0 || hasInlineMenuMarkup === 0) {
      test.skip(
        true,
        "This store's header is configured as a drawer at every width (or has no menu " +
          'assigned), so there is no inline-nav breakpoint to verify. Set the header menu ' +
          'type to "dropdown"/"mega menu" in the Theme Editor to exercise this test.',
      );
    }

    const drawerVisible = await drawerToggle.first().isVisible();
    const inlineVisible = await inlineMenu.first().isVisible();

    if (width < NAV_BREAKPOINT) {
      expect(
        drawerVisible,
        `At ${width}px (below the ${NAV_BREAKPOINT}px breakpoint) the hamburger/drawer must be ` +
          'visible — it is the only way to reach navigation on a narrow screen.',
      ).toBe(true);
      expect(
        inlineVisible,
        `At ${width}px the full inline nav must be hidden. Showing both it and the drawer ` +
          'duplicates every link in the tab order and announces the menu twice to a screen reader.',
      ).toBe(false);
    } else {
      expect(
        inlineVisible,
        `At ${width}px (at or above the ${NAV_BREAKPOINT}px breakpoint) the full inline nav must ` +
          'be visible; hiding it behind a hamburger on desktop buries the whole catalogue ' +
          'one click deeper.',
      ).toBe(true);
      expect(
        drawerVisible,
        `At ${width}px the drawer toggle must be hidden — otherwise the navigation exists twice.`,
      ).toBe(false);
    }
  });
});

/* ══════════════════════════════════════════════════════════════════════
   TYPE SIZE AT MOBILE
   ══════════════════════════════════════════════════════════════════════ */

/**
 * Measure every element that renders its own text, and report what falls under
 * the floor.
 *
 * Returns the counts as well as the offenders: a check that examined nothing
 * reports an empty offender list, which is indistinguishable from a pass.
 */
async function findIllegibleText(page: Page) {
  return page.evaluate(
    ({ floor, finePrintFloor, knownUpstream, knownEbajra }) => {
      const tooSmall: string[] = [];
      const ebajraTooSmall: string[] = [];
      let examined = 0;
      let examinedEbajra = 0;

      for (const el of Array.from(document.body.querySelectorAll('*')).slice(0, 4000)) {
        const element = el as HTMLElement;

        /* Only elements that render their OWN text — otherwise every ancestor
           is reported for the same string. */
        const ownText = Array.from(element.childNodes)
          .filter((n) => n.nodeType === Node.TEXT_NODE)
          .map((n) => n.textContent ?? '')
          .join('')
          .trim();
        if (ownText.length < 2) continue;

        const style = getComputedStyle(element);
        if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') continue;

        const rect = element.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;

        /* Screen-reader-only text has no visual size to speak of. */
        if (element.closest('.visually-hidden, .ebajra-visually-hidden, [aria-hidden="true"]')) continue;
        /* sup/sub are typographically required to be smaller. */
        if (['SUP', 'SUB'].includes(element.tagName)) continue;

        const fontSize = parseFloat(style.fontSize);
        if (!Number.isFinite(fontSize)) continue;

        const classes = Array.from(element.classList);
        const label =
          `<${element.tagName.toLowerCase()}${classes.length ? `.${classes.slice(0, 3).join('.')}` : ''}> ` +
          `${fontSize.toFixed(1)}px — "${ownText.slice(0, 40)}"`;

        const isEbajra = classes.some((c) => c.startsWith('ebajra-')) || !!element.closest('[data-testid^="ebajra-"]');
        const finePrintExempt = classes.some((c) => knownEbajra.includes(c));
        const upstreamExempt = classes.some((c) => knownUpstream.includes(c));

        examined++;
        if (isEbajra) examinedEbajra++;

        if (isEbajra && fontSize < (finePrintExempt ? finePrintFloor : floor)) {
          ebajraTooSmall.push(
            finePrintExempt ? `${label}  (fine-print exemption: floor is ${finePrintFloor}px)` : label,
          );
        }
        if (!upstreamExempt && !finePrintExempt && fontSize < floor) tooSmall.push(label);
      }

      return {
        tooSmall: tooSmall.slice(0, 12),
        ebajraTooSmall: ebajraTooSmall.slice(0, 12),
        examined,
        examinedEbajra,
      };
    },
    {
      floor: MIN_FONT_PX,
      finePrintFloor: FINE_PRINT_FONT_PX,
      knownUpstream: KNOWN_SMALL_TEXT_UPSTREAM,
      knownEbajra: KNOWN_SMALL_TEXT_EBAJRA,
    },
  );
}

/** The two message bodies, so the home and styleguide tests report identically. */
function illegibleTextMessages(width: number) {
  return {
    ebajra:
      `eBajra-authored text below ${MIN_FONT_PX}px at ${width}px. Use --ebajra-text-size-xs ` +
      `(1.2rem = 12px) or larger; --ebajra-text-size-2xs (${FINE_PRINT_FONT_PX}px) is reserved ` +
      'for fine print, and the classes allowed to use it are named in ' +
      `KNOWN_SMALL_TEXT_EBAJRA (${KNOWN_SMALL_TEXT_EBAJRA.join(', ')}).`,
    all:
      `Text below ${MIN_FONT_PX}px at ${width}px, outside the acknowledged upstream-Dawn ` +
      `selectors (${KNOWN_SMALL_TEXT_UPSTREAM.join(', ')}). Anything new that dips under the ` +
      'floor is a legibility regression — pick a --ebajra-text-size-* token.',
  };
}

describeLive('responsive — legibility at mobile widths', () => {
  test('no text on the home page renders below the minimum legible size', async ({ page }, testInfo) => {
    const width = page.viewportSize()?.width ?? 0;
    test.skip(
      width >= 750,
      `This check targets mobile widths; ${testInfo.project.name} is ${width}px. ` +
        'It runs in mobile-375 and mobile-749.',
    );

    await visit(page, '/');
    await scrollThrough(page);

    const findings = await findIllegibleText(page);
    const message = illegibleTextMessages(width);

    expect(
      findings.examined,
      'No text-bearing elements were measured on the home page, so this check proved nothing.',
    ).toBeGreaterThan(0);

    expect(findings.ebajraTooSmall, message.ebajra).toEqual([]);
    expect(findings.tooSmall, message.all).toEqual([]);
  });

  test('no eBajra component renders text below the minimum legible size', async ({ page }, testInfo) => {
    /* THIS is where the eBajra half of the check gets anything to look at.
       The home page runs stock Dawn sections — `grep -rn "render 'ebajra-"`
       outside sections/ebajra-styleguide.liquid finds only usage examples
       inside the snippets' own comment headers — so measuring only "/" left
       the eBajra floor policing an empty set and passing every time. The
       styleguide renders every primitive and every variant at once, which
       makes it the one surface where this assertion can fail. */
    const width = page.viewportSize()?.width ?? 0;
    test.skip(
      width >= 750,
      `This check targets mobile widths; ${testInfo.project.name} is ${width}px. ` +
        'It runs in mobile-375 and mobile-749.',
    );

    await gotoStyleguide(page);
    await scrollThrough(page);

    const findings = await findIllegibleText(page);
    const message = illegibleTextMessages(width);

    expect(
      findings.examinedEbajra,
      'No eBajra-authored text was found on the styleguide, so the eBajra floor examined an ' +
        'empty set and this test could not have failed. Either the primitives are not ' +
        'rendering or the page under test is not the styleguide.',
    ).toBeGreaterThan(0);

    expect(findings.ebajraTooSmall, message.ebajra).toEqual([]);
    expect(findings.tooSmall, message.all).toEqual([]);
  });
});

/* ══════════════════════════════════════════════════════════════════════
   LAYOUT SHIFT
   ══════════════════════════════════════════════════════════════════════ */

describeLive('responsive — layout stability', () => {
  test('every image reserves its space before it loads', async ({ page }, testInfo) => {
    /* An <img> with no intrinsic size is 0px tall until its bytes arrive, then
       it shoves everything below it down the page. On a phone over 4G that is
       hundreds of milliseconds of the customer reading, then losing, the thing
       they were about to tap. Either width+height attributes (the browser
       derives the ratio) or a CSS aspect-ratio fixes it — .ebajra-media exists
       precisely to make the second option a one-liner. */
    for (const path of ['/', '/collections/all']) {
      await visit(page, path);
      await scrollThrough(page);

      const offenders = await page.evaluate(() => {
        const results: string[] = [];

        for (const img of Array.from(document.images)) {
          const style = getComputedStyle(img);
          if (style.display === 'none' || style.visibility === 'hidden') continue;

          const rect = img.getBoundingClientRect();
          if (rect.width === 0 && rect.height === 0) continue;

          const hasAttributes = img.hasAttribute('width') && img.hasAttribute('height');
          const hasAspectRatio = style.aspectRatio !== 'auto' && style.aspectRatio !== '';

          /* A wrapper that pins the ratio (.ebajra-media, Dawn's .media) is
             just as good — the space is reserved either way. */
          let wrapperReserves = false;
          let parent: HTMLElement | null = img.parentElement;
          for (let depth = 0; parent && depth < 3; depth++, parent = parent.parentElement) {
            const parentStyle = getComputedStyle(parent);
            if (
              (parentStyle.aspectRatio !== 'auto' && parentStyle.aspectRatio !== '') ||
              (parentStyle.paddingBottom.endsWith('%') && parseFloat(parentStyle.paddingBottom) > 0)
            ) {
              wrapperReserves = true;
              break;
            }
          }

          if (hasAttributes || hasAspectRatio || wrapperReserves) continue;

          const source = (img.currentSrc || img.src || '(no src)').split('/').pop() ?? '';
          results.push(
            `<img class="${img.className || '—'}" src="…${source.slice(0, 40)}"> ` +
              `rendered ${rect.width.toFixed(0)}x${rect.height.toFixed(0)}`,
          );
          if (results.length >= 8) break;
        }
        return results;
      });

      expect(
        offenders,
        `Image(s) on ${path} @ ${testInfo.project.name} reserve no space before loading, so ` +
          'the page jumps when they arrive (Cumulative Layout Shift). Give the <img> width and ' +
          'height attributes, or wrap it in .ebajra-media and set --ebajra-media-ratio.',
      ).toEqual([]);
    }
  });
});
