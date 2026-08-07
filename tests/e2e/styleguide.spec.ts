/**
 * ════════════════════════════════════════════════════════════════════════
 * styleguide.spec.ts  —  @live
 * ════════════════════════════════════════════════════════════════════════
 *
 * The styleguide page renders every primitive in the class API at once, which
 * makes it the cheapest possible place to ask the question that matters:
 *
 *     DID THE CSS ACTUALLY APPLY?
 *
 * That question is not rhetorical here. Dawn stores colours as raw "R,G,B"
 * triplets (`--color-foreground: 18,18,18`), and our tokens preserve that so
 * alpha can be composed at the point of use. The consequence is that a
 * missing rgb() wrapper —
 *
 *     color: var(--ebajra-text);        ✗  computes to `color: 18,18,18`
 *     color: rgb(var(--ebajra-text));   ✓
 *
 * — is not an error. It is an INVALID declaration, dropped silently by the
 * parser, and the element inherits instead. There is no console warning, no
 * failed build, no red squiggle. The page looks 90% right. design-system.spec.ts
 * catches the source pattern; this file catches the rendered consequence,
 * including every path the source scan cannot see (cascade order, specificity,
 * a scheme wrapper, a Dawn rule winning).
 *
 * The motion suites at the bottom of the file ask a different question of the
 * same rendered page — "can this theme hide its own content and never give it
 * back?" — and live here because that is also a browser-only question and this
 * is the file that already knows how to reach a rendered page.
 *
 * Everything here needs the `shopify theme dev` proxy; describeLive self-skips
 * loudly when it is not running.
 */

import { test, expect, type Page } from '@playwright/test';
import {
  acceptCookiesIfPresent,
  describeLive,
  gotoStyleguide,
  PANEL_SELECTOR,
  PANEL_TESTID_PREFIX,
  STYLEGUIDE_ROOT_TESTID,
} from './helpers/storefront';

/* ══════════════════════════════════════════════════════════════════════
   COLOUR MATHS (in Node, on values read out of the browser)
   ══════════════════════════════════════════════════════════════════════ */

type Rgb = { r: number; g: number; b: number; a: number };

function parseColor(value: string): Rgb | null {
  const match = value.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.%]+))?\s*\)/i);
  if (!match) return null;
  const alphaRaw = match[4];
  const a = alphaRaw === undefined ? 1 : alphaRaw.endsWith('%') ? parseFloat(alphaRaw) / 100 : parseFloat(alphaRaw);
  return { r: Number(match[1]), g: Number(match[2]), b: Number(match[3]), a };
}

function isTransparent(value: string): boolean {
  const rgb = parseColor(value);
  return !rgb || rgb.a === 0;
}

/** WCAG relative luminance. */
function luminance({ r, g, b }: Rgb): number {
  const channel = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** Composite a possibly-translucent foreground over an opaque backdrop. */
function flatten(fg: Rgb, bg: Rgb): Rgb {
  return {
    r: fg.r * fg.a + bg.r * (1 - fg.a),
    g: fg.g * fg.a + bg.g * (1 - fg.a),
    b: fg.b * fg.a + bg.b * (1 - fg.a),
    a: 1,
  };
}

/**
 * Contrast of `foreground` against `background`, where `background` may itself
 * be translucent and is then composited over `backdrop`.
 *
 * The backdrop is what a ghost or secondary button's label is ACTUALLY read
 * against: those variants set `background-color: transparent`, so measuring the
 * label against the button's own background measures it against nothing.
 */
function contrastRatio(foreground: string, background: string, backdrop?: string): number | null {
  const fg = parseColor(foreground);
  let bg = parseColor(background);
  if (!fg || !bg) return null;

  if (bg.a < 1) {
    const under = backdrop ? parseColor(backdrop) : null;
    if (!under || under.a === 0) return null;
    bg = flatten(bg, under);
  }

  const composited = luminance(flatten(fg, bg));
  const beneath = luminance(bg);
  const [light, dark] = composited > beneath ? [composited, beneath] : [beneath, composited];
  return (light + 0.05) / (dark + 0.05);
}

/* ══════════════════════════════════════════════════════════════════════
   THE CONTRACT UNDER TEST
   ══════════════════════════════════════════════════════════════════════ */

/** Raw "R,G,B" triplets. Every one must be wrapped at the point of use. */
const TRIPLET_TOKENS = [
  '--ebajra-surface',
  '--ebajra-surface-contrast',
  '--ebajra-text',
  '--ebajra-accent',
  '--ebajra-on-accent',
  '--ebajra-accent-secondary',
  '--ebajra-on-accent-secondary',
  '--ebajra-link',
  '--ebajra-shadow',
  '--ebajra-status',
];

const ALPHA_TOKENS = [
  '--ebajra-alpha-strong',
  '--ebajra-alpha-default',
  '--ebajra-alpha-muted',
  '--ebajra-alpha-subtle',
  '--ebajra-alpha-border',
  '--ebajra-alpha-border-strong',
  '--ebajra-alpha-scrim',
  '--ebajra-alpha-hover-wash',
  '--ebajra-alpha-press-wash',
];

/**
 * Panels the styleguide must present, as `ebajra-panel-<family>` testids.
 *
 * One per token group and one per class-API family — everything the design
 * system publishes has to be visible on the page that reviews it.
 *
 * Extras (colour pairings, type rhythm, the colour-scheme matrix) are NOT
 * listed: some are behind section settings, and requiring them would fail a
 * perfectly valid store configuration. They are still checked for visibility
 * by the panel sweep above if they render.
 */
const REQUIRED_PANEL_FAMILIES = [
  /* token groups */
  'color',
  'alpha',
  'space',
  'type',
  'radius',
  'elevation',
  'icon',
  'focus',
  /* class API */
  'button',
  'icon-button',
  'field',
  'select',
  'checkbox',
  'radio',
  'card',
  'surface',
  'badge',
  'stack',
  'cluster',
  'grid',
  'container',
  'media',
  'skeleton',
  'prose',
];

/**
 * Every base class in the fixed class API. design-system.spec.ts proves the CSS
 * defines them; this proves the styleguide actually RENDERS one of each, which
 * is what makes the visual assertions below meaningful rather than vacuous.
 *
 * Deliberately a SUBSET of the list in design-system.spec.ts: the typography
 * utilities (.ebajra-display--*, .ebajra-eyebrow, .ebajra-rule-gold) exist in
 * the stylesheet but have no styleguide panel yet, and requiring a rendered
 * example of something the page does not render would fail a correct store.
 * When they get a panel, add them here.
 */
const CLASS_API_BASES = [
  'button',
  'icon-button',
  'field',
  'select',
  'checkbox',
  'radio',
  'card',
  'surface',
  'badge',
  'stack',
  'cluster',
  'grid',
  'container',
  'media',
  'skeleton',
  'prose',
  'visually-hidden',
  'focusable',
];

/** 44px — WCAG 2.1 SC 2.5.5 (Enhanced), and what --ebajra-control-h encodes. */
const TARGET_SIZE_PX = 44;
/** The documented exception: --ebajra-control-h-sm, only inside a larger target. */
const SMALL_TARGET_SIZE_PX = 36;

describeLive('styleguide — every primitive renders', () => {
  test('the styleguide root and all of its panels are visible', async ({ page }) => {
    await gotoStyleguide(page);

    const root = page.getByTestId(STYLEGUIDE_ROOT_TESTID);
    await expect(
      root,
      `No element with data-testid="${STYLEGUIDE_ROOT_TESTID}". The styleguide must ` +
        'declare itself so tests can find it without depending on markup structure.',
    ).toBeVisible();

    const panels = page.locator(PANEL_SELECTOR);
    const count = await panels.count();

    expect(
      count,
      `No ${PANEL_SELECTOR} panels found. Each part of the design system gets its own ` +
        'panel with a data-testid — that is what makes this page testable at all.',
    ).toBeGreaterThan(0);

    /* Visible AND non-empty: a panel that renders as a 0px box is a panel whose
       contents failed, which is exactly the failure we are hunting. */
    const empty: string[] = [];
    for (let i = 0; i < count; i++) {
      const panel = panels.nth(i);
      const id = (await panel.getAttribute('data-testid')) ?? `panel #${i}`;
      await expect(panel, `Panel "${id}" is not visible.`).toBeVisible();
      const box = await panel.boundingBox();
      if (!box || box.width < 1 || box.height < 1) empty.push(id);
    }

    expect(
      empty,
      'Panel(s) rendered with no area. Either the markup is empty or its layout primitive ' +
        '(.ebajra-stack / .ebajra-grid / .ebajra-cluster) collapsed.',
    ).toEqual([]);
  });

  test('every documented panel is present', async ({ page }) => {
    /* A component that is not on the styleguide is a component nobody reviews,
       nobody regression-tests, and nobody knows exists. */
    await gotoStyleguide(page);

    const ids = await page
      .locator(PANEL_SELECTOR)
      .evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-testid') ?? ''));

    const missing = REQUIRED_PANEL_FAMILIES.map((family) => `${PANEL_TESTID_PREFIX}${family}`).filter(
      (testId) => !ids.includes(testId),
    );

    expect(
      missing,
      `Missing styleguide panel(s). Found: [${ids.join(', ') || 'none'}]. Every token group and ` +
        'every class-API family needs a panel, so the whole system is visible to review — and ' +
        'so the assertions below have something real to inspect.',
    ).toEqual([]);
  });

  test('every class in the fixed API renders at least one real example', async ({ page }) => {
    /* The visual assertions further down only mean something if the elements
       they inspect are actually on the page. A styleguide that documents a
       class it never instantiates gives false confidence to every one of them. */
    await gotoStyleguide(page);

    const counts = await page.evaluate(
      (bases) =>
        Object.fromEntries(bases.map((base) => [base, document.querySelectorAll(`.ebajra-${base}`).length])) as Record<
          string,
          number
        >,
      CLASS_API_BASES,
    );

    const missing = CLASS_API_BASES.filter((base) => counts[base] === 0);

    expect(
      missing.map((base) => `.ebajra-${base}`),
      'Class(es) from the fixed API with no rendered example on the styleguide. Either the ' +
        'markup never uses them (so nobody can review them) or the snippet that renders them ' +
        'is failing silently.',
    ).toEqual([]);
  });
});

describeLive('styleguide — computed styles actually resolve', () => {
  test('the token layer is live and colour tokens are raw triplets', async ({ page }) => {
    /* ⚠ THE HIGHEST-VALUE ASSERTION IN THIS SUITE.
       If the token layer is not rendered, or a colour token got "helpfully"
       rewritten to rgb(...) at the source, every rgba(var(--ebajra-text), a)
       downstream becomes invalid and is dropped. Nothing else in the page
       reports that. Reading the custom properties straight off :root proves
       the contract at the only place it can be broken. */
    await gotoStyleguide(page);

    const resolved = await page.evaluate(
      (names) => {
        const style = getComputedStyle(document.documentElement);
        const out: Record<string, string> = {};
        for (const name of names) out[name] = style.getPropertyValue(name).trim();
        return out;
      },
      [...TRIPLET_TOKENS, ...ALPHA_TOKENS, '--ebajra-space-md', '--ebajra-control-h', '--ebajra-focus-ring'],
    );

    for (const token of TRIPLET_TOKENS) {
      expect(
        resolved[token],
        `${token} resolved to "" — the token layer is not on the page. Check that ` +
          "layout/theme.liquid renders 'ebajra-tokens' AFTER Dawn's own colour-scheme block.",
      ).not.toBe('');

      expect(
        resolved[token],
        `${token} = "${resolved[token]}", expected a raw "R,G,B" triplet such as "18,18,18". ` +
          'Colour tokens must stay triplets so consumers can compose alpha: ' +
          'rgba(var(--ebajra-text), var(--ebajra-alpha-muted)). If this is already a colour ' +
          'function, every rgba(var(--ebajra-…), a) in the theme is now invalid and silently dropped.',
      ).toMatch(/^\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}$/);
    }

    for (const token of ALPHA_TOKENS) {
      const value = Number(resolved[token]);
      expect(
        Number.isFinite(value) && value >= 0 && value <= 1,
        `${token} = "${resolved[token]}", expected a unitless number in [0,1]. Alpha tokens are ` +
          'multiplied into rgba(); a length here makes every consuming declaration invalid.',
      ).toBe(true);
    }

    /* 1rem = 10px in this theme (html { font-size: 62.5% }). If that ever
       changes, every spacing value in the design system silently rescales. */
    expect(
      resolved['--ebajra-space-md'],
      `--ebajra-space-md = "${resolved['--ebajra-space-md']}", expected "1rem". Dawn sets ` +
        'html{font-size:62.5%} so 1rem = 10px and the whole scale is base-10.',
    ).toBe('1rem');

    expect(
      resolved['--ebajra-focus-ring'],
      '--ebajra-focus-ring resolved to nothing. Focus indicators across the design system ' +
        'reference this single token; empty here means no keyboard user can see where they are.',
    ).not.toBe('');
  });

  test('colour tokens re-resolve per colour scheme', async ({ page }) => {
    /* WHY: a custom property's var() references are substituted where the
       property is DECLARED. Declared once on :root, --ebajra-surface freezes
       against the root scheme, and any section wrapped in .color-scheme-3
       renders the wrong colour with no error. The token layer avoids this by
       re-declaring inside every .color-<id> block; this proves it at runtime. */
    await gotoStyleguide(page);

    const mismatches = await page.evaluate(() => {
      const out: string[] = [];
      const scoped = document.querySelectorAll('[class*="color-"]');

      for (const element of Array.from(scoped).slice(0, 40)) {
        const style = getComputedStyle(element);
        const pairs: [string, string][] = [
          ['--ebajra-surface', '--color-background'],
          ['--ebajra-text', '--color-foreground'],
        ];
        for (const [ours, dawns] of pairs) {
          const mine = style.getPropertyValue(ours).trim();
          const theirs = style.getPropertyValue(dawns).trim();
          if (!mine || !theirs) continue;
          if (mine !== theirs) {
            const scheme = Array.from(element.classList).find((c) => c.startsWith('color-')) ?? '?';
            out.push(`${scheme}: ${ours}="${mine}" but ${dawns}="${theirs}"`);
          }
        }
      }
      return out;
    });

    expect(
      mismatches,
      'A colour token did not follow its colour scheme. It was computed once against the ' +
        'root scheme and frozen — declare colour tokens INSIDE the settings.color_schemes ' +
        'loop in snippets/ebajra-tokens.liquid, never on :root alone.',
    ).toEqual([]);
  });

  test('buttons paint a real background and a readable label', async ({ page }) => {
    /* This is the rendered form of the triplet bug. `background-color:
       var(--ebajra-accent)` is invalid, so it falls back to transparent — a
       primary button that looks like a link. Nothing else in the stack notices. */
    await gotoStyleguide(page);

    const primary = page.locator('.ebajra-button--primary').first();
    await expect(
      primary,
      'No .ebajra-button--primary on the styleguide. The primary action is the one ' +
        'component whose styling failure is most expensive, so it must be on the page.',
    ).toBeVisible();

    const paints = await page.evaluate(() => {
      /* The nearest ancestor with an opaque background — what the button is
         really composited against, and the only sane operand for a --ghost or
         --secondary label, whose own background is transparent by design. */
      const backdropOf = (el: Element): string => {
        let node: HTMLElement | null = el.parentElement;
        while (node) {
          const bg = getComputedStyle(node).backgroundColor;
          if (bg && !/rgba\(\s*0,\s*0,\s*0,\s*0\s*\)|transparent/.test(bg)) return bg;
          node = node.parentElement;
        }
        return 'rgb(255, 255, 255)';
      };

      const read = (selector: string) => {
        const el = document.querySelector(selector);
        if (!el) return null;
        const style = getComputedStyle(el);
        return {
          background: style.backgroundColor,
          color: style.color,
          borderColor: style.borderTopColor,
          backdrop: backdropOf(el),
        };
      };

      return {
        primary: read('.ebajra-button--primary'),
        secondary: read('.ebajra-button--secondary'),
        ghost: read('.ebajra-button--ghost'),
      };
    });

    const primaryPaint = paints.primary!;
    expect(
      isTransparent(primaryPaint.background),
      `.ebajra-button--primary has background-color: ${primaryPaint.background} (transparent). ` +
        'That is the signature of an unwrapped colour token: `background-color: var(--ebajra-accent)` ' +
        'computes to `18,18,18`, is invalid, and is dropped. Write rgb(var(--ebajra-accent)).',
    ).toBe(false);

    for (const [variant, paint] of Object.entries(paints)) {
      if (!paint) continue;

      const ratio = contrastRatio(paint.color, paint.background, paint.backdrop);
      expect(
        ratio,
        `Could not parse .ebajra-button--${variant} colours (color: ${paint.color}, ` +
          `background: ${paint.background}, backdrop: ${paint.backdrop})`,
      ).not.toBeNull();

      expect(
        ratio!,
        `.ebajra-button--${variant} label contrast is ${ratio!.toFixed(2)}:1 — colour ${paint.color} ` +
          `on ${isTransparent(paint.background) ? `its backdrop ${paint.backdrop}` : paint.background}. ` +
          'WCAG 1.4.3 requires 4.5:1. A label that inherited body text instead of ' +
          '--ebajra-on-accent lands exactly here, and so does a gold accent used as an ink ' +
          '(#BA8843 is 3.14:1 on white).',
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  test('button variants are visually distinct from one another', async ({ page }) => {
    /* If --primary, --secondary and --ghost all paint identically, one of the
       three rule blocks did not apply. Users cannot tell the primary action
       from the escape hatch, and no single-element assertion would notice. */
    await gotoStyleguide(page);

    const paints = await page.evaluate(() => {
      const read = (selector: string) => {
        const el = document.querySelector(selector);
        if (!el) return null;
        const s = getComputedStyle(el);
        return `${s.backgroundColor}|${s.color}|${s.borderTopColor}|${s.borderTopWidth}`;
      };
      return {
        primary: read('.ebajra-button--primary'),
        secondary: read('.ebajra-button--secondary'),
        ghost: read('.ebajra-button--ghost'),
      };
    });

    const present = Object.entries(paints).filter(([, v]) => v !== null) as [string, string][];
    expect(
      present.length,
      'Fewer than two button variants found on the styleguide; cannot compare them.',
    ).toBeGreaterThanOrEqual(2);

    const duplicates = present
      .flatMap(([nameA, valueA], i) =>
        present.slice(i + 1).map(([nameB, valueB]) => (valueA === valueB ? `${nameA} === ${nameB}` : null)),
      )
      .filter(Boolean) as string[];

    expect(
      duplicates,
      'Button variants render identically (same background, colour, border). One of the ' +
        'variant rule blocks is not applying — check for an unwrapped colour token or a ' +
        'selector that never matches.',
    ).toEqual([]);
  });

  test('surfaces, cards and badges resolve their borders and elevation', async ({ page }) => {
    /* --ebajra-border and --ebajra-elevation-* are complete shorthand values
       built from rgba(var(--ebajra-…)). If the underlying triplet is broken,
       the whole shorthand is invalid and the border/shadow simply vanishes —
       a flat page that reads as "the design was never applied". */
    await gotoStyleguide(page);

    const findings = await page.evaluate(() => {
      const out: string[] = [];
      const check = (selector: string, label: string) => {
        const el = document.querySelector(selector) as HTMLElement | null;
        if (!el) return;
        const s = getComputedStyle(el);
        const hasBorder = parseFloat(s.borderTopWidth) > 0 && s.borderTopStyle !== 'none';
        const hasShadow = s.boxShadow !== 'none' && s.boxShadow !== '';
        const hasBackground = !/rgba\(\s*0,\s*0,\s*0,\s*0\s*\)/.test(s.backgroundColor);
        if (!hasBorder && !hasShadow && !hasBackground) {
          out.push(
            `${label} (${selector}) has no border, no shadow and no background — ` +
              `border: ${s.borderTopWidth} ${s.borderTopStyle}, box-shadow: ${s.boxShadow}, ` +
              `background: ${s.backgroundColor}`,
          );
        }
      };
      check('.ebajra-surface--bordered', 'Bordered surface');
      check('.ebajra-surface--raised', 'Raised surface');
      check('.ebajra-card', 'Card');
      check('.ebajra-badge--solid', 'Solid badge');
      check('.ebajra-badge--outline', 'Outline badge');
      return out;
    });

    expect(
      findings,
      'Container primitive(s) rendered with no visible boundary at all. Check that ' +
        'var(--ebajra-border) / var(--ebajra-elevation-*) resolve — both are built from ' +
        'rgba(var(--ebajra-text)) and rgba(var(--ebajra-shadow)), so a broken triplet takes ' +
        'the entire shorthand down with it.',
    ).toEqual([]);
  });
});

describeLive('styleguide — accessibility', () => {
  test('every interactive control has at least a 44x44 hit area', async ({ page }) => {
    /* --ebajra-control-h is 4.4rem = 44px precisely so this is the default
       rather than something to remember. The documented exception is the --sm
       size (3.6rem = 36px), which is only for controls nested inside an
       already-large target; those are held to 36px instead.
       Inline links inside prose are exempt — WCAG 2.5.8 exempts text links,
       and enforcing 44px there would mandate double-spaced paragraphs. */
    await gotoStyleguide(page);

    const audit = await page.evaluate(
      ({ target, smallTarget, rootTestId, panelSelector }) => {
        /* Audit our own components only. Falling back to <body> would drag in
           Dawn's header and footer, whose target sizes are upstream's contract,
           not ours — and a failure there would be unactionable noise. */
        const root = document.querySelector(`[data-testid="${rootTestId}"]`);
        const roots: Element[] = root ? [root] : Array.from(document.querySelectorAll(panelSelector));

        const selector = [
          '.ebajra-button',
          '.ebajra-icon-button',
          '.ebajra-select',
          '.ebajra-field__input',
          '.ebajra-checkbox',
          '.ebajra-radio',
          'button',
          'select',
          'textarea',
          'input:not([type="hidden"])',
          '[role="button"]',
        ].join(',');

        const describe = (el: Element) =>
          `${el.tagName.toLowerCase()}${el.className ? `.${String(el.className).trim().split(/\s+/).join('.')}` : ''}`;

        const results: string[] = [];
        const controls = new Set<Element>();
        for (const scope of roots) for (const el of Array.from(scope.querySelectorAll(selector))) controls.add(el);

        for (const el of controls) {
          const element = el as HTMLElement;
          const style = getComputedStyle(element);
          if (style.display === 'none' || style.visibility === 'hidden') continue;

          /* Inline text links inside long-form copy are exempt. */
          if (element.closest('.ebajra-prose') && element.tagName === 'A') continue;

          /* A native checkbox/radio is usually visually hidden with its label
             acting as the target — measure the target the user can actually hit. */
          let measured: Element = element;
          const isNativeToggle =
            element instanceof HTMLInputElement && (element.type === 'checkbox' || element.type === 'radio');
          if (isNativeToggle) {
            measured = element.closest('.ebajra-checkbox, .ebajra-radio, label') ?? element;
          }

          const rect = measured.getBoundingClientRect();
          if (rect.width === 0 && rect.height === 0) continue; // not rendered

          const className = String(element.className ?? '');
          const isSmallVariant = /--sm(\s|$)/.test(className);
          const minimum = isSmallVariant ? smallTarget : target;

          /* Allow a sub-pixel tolerance: 4.4rem can compute to 43.99px. */
          if (rect.width < minimum - 0.5 || rect.height < minimum - 0.5) {
            results.push(
              `${describe(element)} is ${rect.width.toFixed(1)}x${rect.height.toFixed(1)}px, ` +
                `needs ${minimum}x${minimum}`,
            );
          }
        }
        return { offenders: results, examined: controls.size };
      },
      {
        target: TARGET_SIZE_PX,
        smallTarget: SMALL_TARGET_SIZE_PX,
        rootTestId: STYLEGUIDE_ROOT_TESTID,
        panelSelector: PANEL_SELECTOR,
      },
    );

    /* Guard against the test passing because it measured nothing. */
    expect(
      audit.examined,
      'No interactive controls were found inside the styleguide, so this test proved nothing. ' +
        'The styleguide must render real, focusable examples — not screenshots of them.',
    ).toBeGreaterThan(0);

    expect(
      audit.offenders,
      `Control(s) below the ${TARGET_SIZE_PX}px target size (WCAG 2.1 SC 2.5.5 Enhanced; ` +
        `--ebajra-control-h encodes exactly this). A small visual icon can still carry a large ` +
        'target via padding or an ::after overlay — shrink the ink, not the hit area.',
    ).toEqual([]);
  });

  test('every keyboard-focusable element shows a visible focus indicator', async ({ page }) => {
    /* Dawn copy-pastes its focus ring literal at 28 sites across 9 files while
       the token that defines it is used 4 times, so "focus styling" here is
       historically unreliable. Tabbing the real page is the only way to know
       a keyboard user can see where they are. */
    await gotoStyleguide(page);

    /* Start from a known place so the tab order is deterministic. */
    await page
      .locator('body')
      .click({ position: { x: 2, y: 2 } })
      .catch(() => {});
    await page.keyboard.press('Tab');

    const offenders: string[] = [];
    let focusedCount = 0;

    for (let step = 0; step < 40; step++) {
      const focused = await page.evaluate(
        ({ rootTestId, panelSelector }) => {
          const el = document.activeElement as HTMLElement | null;
          if (!el || el === document.body || el === document.documentElement) return null;

          /* Cycle detection has to key on the ELEMENT, not on the step counter:
           the tab order on this page wraps well before 40 stops, and a key that
           includes the counter is unique every iteration, so the guard never
           fires and the loop re-measures the same elements two or three times.
           A stamp on the node itself is the identity we actually need. */
          const alreadySeen = el.hasAttribute('data-ebajra-tabstop-seen');
          el.setAttribute('data-ebajra-tabstop-seen', '');

          const style = getComputedStyle(el);
          const rect = el.getBoundingClientRect();
          return {
            alreadySeen,
            description: `${el.tagName.toLowerCase()}${
              el.className ? `.${String(el.className).trim().split(/\s+/).slice(0, 3).join('.')}` : ''
            }`,
            outlineStyle: style.outlineStyle,
            outlineWidth: style.outlineWidth,
            outlineColor: style.outlineColor,
            boxShadow: style.boxShadow,
            /* A background/border change is also a legitimate indicator. */
            background: style.backgroundColor,
            borderWidth: style.borderTopWidth,
            visible: rect.width > 0 && rect.height > 0,
            inStyleguide: !!el.closest(`[data-testid="${rootTestId}"], ${panelSelector}`),
          };
        },
        { rootTestId: STYLEGUIDE_ROOT_TESTID, panelSelector: PANEL_SELECTOR },
      );

      if (!focused) break;
      /* Tab order wrapped back to something we have already judged. */
      if (focused.alreadySeen) break;

      /* Only judge our own components. Dawn's header/footer is upstream code
         and its focus styling is not this suite's contract. */
      if (focused.inStyleguide && focused.visible) {
        focusedCount++;

        const hasOutline = focused.outlineStyle !== 'none' && parseFloat(focused.outlineWidth || '0') > 0;
        const hasRing = focused.boxShadow !== 'none' && focused.boxShadow !== '';

        if (!hasOutline && !hasRing) {
          offenders.push(
            `${focused.description} — outline: ${focused.outlineStyle} ${focused.outlineWidth}, ` +
              `box-shadow: ${focused.boxShadow}`,
          );
        }
      }

      await page.keyboard.press('Tab');
    }

    expect(
      focusedCount,
      'Tabbing never reached a focusable element inside the styleguide. Either the page has ' +
        'no interactive examples, or something is trapping/suppressing focus.',
    ).toBeGreaterThan(0);

    expect(
      offenders,
      'Focused element(s) with no visible indicator. Apply .ebajra-focusable / ' +
        'box-shadow: var(--ebajra-focus-ring) on :focus-visible. The ring is deliberately ' +
        'two-layer (surface then text colour) so it stays visible on light AND dark schemes — ' +
        'a single-colour ring disappears against one of them.',
    ).toEqual([]);
  });

  test('motion is disabled for prefers-reduced-motion', async ({ page }) => {
    /* The token layer documents that the primitives stylesheet zeroes the
       --ebajra-duration-* tokens under this query, which turns motion off
       everywhere at once. Verified here rather than trusted (WCAG 2.3.3). */
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await gotoStyleguide(page);

    const durations = await page.evaluate(() => {
      const style = getComputedStyle(document.documentElement);
      return {
        fast: style.getPropertyValue('--ebajra-duration-fast').trim(),
        base: style.getPropertyValue('--ebajra-duration-base').trim(),
        slow: style.getPropertyValue('--ebajra-duration-slow').trim(),
      };
    });

    for (const [name, value] of Object.entries(durations)) {
      if (value === '') continue; // token layer absence is reported by another test
      expect(
        parseFloat(value),
        `--ebajra-duration-${name} = "${value}" under prefers-reduced-motion: reduce. ` +
          'It must be zeroed so every consuming transition stops at once, instead of each ' +
          'component being expected to remember.',
      ).toBe(0);
    }
  });

  test('long-form copy is capped at a readable measure', async ({ page }) => {
    /* Past ~75 characters the eye loses the line return on the way back.
       --ebajra-measure (68ch) exists for this; the test proves .ebajra-prose
       actually applies it rather than stretching to a 1920px viewport. */
    await gotoStyleguide(page);

    const prose = page.locator('.ebajra-prose').first();
    if ((await prose.count()) === 0) {
      test.skip(true, 'No .ebajra-prose example on the styleguide page.');
    }

    const widthInCharacters = await prose.evaluate((el) => {
      const style = getComputedStyle(el);
      const fontSize = parseFloat(style.fontSize) || 16;
      /* ~0.5em per character is the usual approximation for a proportional face. */
      return el.getBoundingClientRect().width / (fontSize * 0.5);
    });

    expect(
      widthInCharacters,
      `.ebajra-prose is roughly ${widthInCharacters.toFixed(0)} characters wide. Line length is ` +
        'the most-ignored readability control; --ebajra-measure caps it at 68ch.',
    ).toBeLessThanOrEqual(90);
  });
});

/* ══════════════════════════════════════════════════════════════════════
   MOTION LAYER — the failsafe, exercised
   ══════════════════════════════════════════════════════════════════════
   assets/ebajra-motion.css starts every reveal target at opacity 0 so it has
   somewhere to animate from. That is a content-disappearing bug unless
   something guarantees the state is temporary, and on a storefront a blank
   page is lost revenue that the merchant never sees — on their machine the
   script runs fine.

   Two mechanisms make it safe, and neither is testable by reading CSS:

     1. The hidden state is gated on `html.ebajra-motion`, a class only
        JavaScript can add. CSS alone can never hide anything.
     2. A 2500ms watchdog in layout/theme.liquid strips that class if
        assets/ebajra-motion.js never sets window.__ebajraMotionReady.

   design-system.spec.ts proves (1) in source. These tests prove both in a
   browser, on the page the customer gets, with the script genuinely broken.
   ══════════════════════════════════════════════════════════════════════ */

/** The gate class. Only JS may add it; the watchdog removes it. */
const MOTION_GATE_CLASS = 'ebajra-motion';
/** Watchdog delay in layout/theme.liquid. */
const MOTION_WATCHDOG_MS = 2500;

const REVEAL_DIRECTIONS = ['fade', 'up', 'down', 'left', 'right', 'scale'];

/**
 * Install probe markup and a record of what the gate class did, BEFORE any of
 * the page's own scripts run.
 *
 * Two things make this necessary rather than lazy:
 *
 *   • No section opts into the motion layer yet — `data-ebajra-reveal` appears
 *     in assets/ebajra-motion.{css,js} and nowhere else. A test that only
 *     measured existing markup would measure an empty set and pass while
 *     proving nothing, which is the failure mode this whole suite exists to
 *     avoid. The mechanism under test (the stylesheet, the gate class, the
 *     inline watchdog) is entirely the real one; only the target element is
 *     ours, and any real reveal markup added later is measured alongside it.
 *
 *   • The class is added and removed faster than a test can poll for it. A
 *     MutationObserver installed before the inline bootstrap records both
 *     edges, so the assertions read a fact instead of racing one.
 */
async function installMotionProbes(page: Page, directions: string[]): Promise<void> {
  await page.addInitScript(
    ({ gateClass, dirs }) => {
      const record = { addedAt: null as number | null, removedAt: null as number | null };
      (window as unknown as Record<string, unknown>).__ebajraGateRecord = record;

      /* Observe `document`, not `document.documentElement`: an init script runs
         against an empty document where <html> does not exist yet, so anything
         that touches documentElement here throws and takes the probe install
         down with it. Observing the document node with subtree+attributes
         catches <html>'s class the moment the parser creates it, which is
         before the inline bootstrap in <head> can run. */
      const observer = new MutationObserver(() => {
        const root = document.documentElement;
        if (!root) return;
        const present = root.classList.contains(gateClass);
        if (present && record.addedAt === null) record.addedAt = performance.now();
        if (!present && record.addedAt !== null && record.removedAt === null) {
          record.removedAt = performance.now();
          observer.disconnect(); // both edges captured; stop watching every class on the page
        }
      });
      observer.observe(document, { subtree: true, attributes: true, attributeFilter: ['class'] });

      const install = () => {
        for (const direction of dirs) {
          const probe = document.createElement('p');
          probe.className = 'ebajra-motion-probe';
          probe.dataset.testid = `ebajra-motion-probe-${direction}`;
          probe.setAttribute('data-ebajra-reveal', direction);
          probe.textContent = `motion probe ${direction}`;
          document.body.prepend(probe);
        }
      };
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', install, { once: true });
      } else {
        install();
      }
    },
    { gateClass: MOTION_GATE_CLASS, dirs: directions },
  );
}

/** Computed opacity/transform of every reveal target on the page. */
async function readRevealStates(page: Page) {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll('[data-ebajra-reveal]')).map((el) => {
      const style = getComputedStyle(el);
      return {
        direction: el.getAttribute('data-ebajra-reveal') ?? '',
        opacity: style.opacity,
        transform: style.transform,
      };
    }),
  );
}

/** `transform` is reported as a matrix; the identity matrix means untransformed. */
const IDENTITY_TRANSFORMS = new Set([
  'none',
  '',
  'matrix(1, 0, 0, 1, 0, 0)',
  'matrix3d(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)',
]);

describeLive('motion layer — prefers-reduced-motion', () => {
  /* Via contextOptions, NOT `test.use({ reducedMotion: 'reduce' })`.
     Playwright's `_combinedContextOptions` fixture (node_modules/playwright/
     lib/index.js) copies a fixed list of options onto the context —
     colorScheme, viewport, locale and so on — and reducedMotion is not on it.
     Set as a top-level option it is accepted, type-checked, and then silently
     dropped: the page runs with no-preference and the test measures the wrong
     scenario while reporting success. Everything in `contextOptions` is
     spread onto the context verbatim, so this form actually reaches the
     browser. The first assertion in the test proves it did. */
  test.use({ contextOptions: { reducedMotion: 'reduce' } });

  test('nothing is hidden or displaced for a user who asked for no motion', async ({ page }) => {
    /* `prefers-reduced-motion: reduce` is not a preference for less animation.
       For a user with a vestibular disorder it is a request to avoid motion
       that causes genuine nausea, and travel + scale reveals are the worst
       offenders. Three independent things must all get it right: the inline
       bootstrap never adds the gate class, ebajra-motion.js never binds, and
       ebajra-motion.css forces the final state under the media query. */
    await installMotionProbes(page, REVEAL_DIRECTIONS);
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await acceptCookiesIfPresent(page);
    await page.waitForLoadState('load').catch(() => {});

    const emulation = await page.evaluate(
      (gateClass) => ({
        reduced: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
        gated: document.documentElement.classList.contains(gateClass),
      }),
      MOTION_GATE_CLASS,
    );

    /* Separate the harness from the theme: if the emulation did not reach the
       page, everything below is measuring the ordinary case and a green result
       would mean nothing. */
    expect(
      emulation.reduced,
      'The browser does not report prefers-reduced-motion: reduce, so the emulation declared by ' +
        'this suite never reached the page and everything below is measuring the ordinary ' +
        'scenario. See the test.use() note above.',
    ).toBe(true);

    expect(
      emulation.gated,
      `<html> carries .${MOTION_GATE_CLASS} under prefers-reduced-motion: reduce. The inline ` +
        'bootstrap in layout/theme.liquid must return before adding it, so these users get ' +
        'static content with no work done and nothing to undo.',
    ).toBe(false);

    const states = await readRevealStates(page);
    expect(
      states.length,
      'No [data-ebajra-reveal] elements were found at all, not even the injected probes, so ' +
        'this test measured nothing. Check installMotionProbes().',
    ).toBeGreaterThanOrEqual(REVEAL_DIRECTIONS.length);

    const offenders = states
      .filter((s) => s.opacity !== '1' || !IDENTITY_TRANSFORMS.has(s.transform))
      .map((s) => `[data-ebajra-reveal="${s.direction}"] opacity: ${s.opacity}, transform: ${s.transform}`);

    expect(
      offenders,
      'Reveal target(s) hidden or displaced under prefers-reduced-motion: reduce. Content must ' +
        'be at its final state immediately — full opacity, no transform (WCAG 2.3.3).',
    ).toEqual([]);

    /* The OS setting can change while the page is open, which leaves the gate
       class already applied. ebajra-motion.css carries an !important override
       for exactly that case; without it, a user who turns reduced motion on
       mid-session is left looking at invisible content. */
    const afterForcedGate = await page.evaluate(async (gateClass) => {
      document.documentElement.classList.add(gateClass);
      await new Promise((resolve) => requestAnimationFrame(resolve));
      return Array.from(document.querySelectorAll('[data-ebajra-reveal]')).map((el) => {
        const style = getComputedStyle(el);
        return { opacity: style.opacity, transform: style.transform };
      });
    }, MOTION_GATE_CLASS);

    const stillHidden = afterForcedGate
      .filter((s) => s.opacity !== '1' || !IDENTITY_TRANSFORMS.has(s.transform))
      .map((s) => `opacity: ${s.opacity}, transform: ${s.transform}`);

    expect(
      stillHidden,
      `With .${MOTION_GATE_CLASS} forced onto <html> — which is what happens when the OS ` +
        'setting changes after load — reveal targets were hidden anyway. The ' +
        '@media (prefers-reduced-motion: reduce) block in assets/ebajra-motion.css must win ' +
        'over the initial states, which is why its declarations carry !important.',
    ).toEqual([]);
  });
});

describeLive('motion layer — the content failsafe', () => {
  test('the watchdog releases the page when the motion script never runs', async ({ page }) => {
    /* ⚠ THE TEST THAT PROVES THE SAFETY MECHANISM.
       Block the vendor bundle AND assets/ebajra-motion.js, so nothing is left
       that can un-hide the page except the watchdog in layout/theme.liquid.
       This is the real-world case where a script is blocked by an extension,
       a corporate proxy, or a CDN hiccup — the merchant never reproduces it,
       and every reveal target stays invisible forever. */
    await page.route('**/vendor-motion-lenis.min.js*', (route) => route.abort());
    await page.route('**/ebajra-motion.js*', (route) => route.abort());
    await installMotionProbes(page, ['up']);

    await page.goto('/', { waitUntil: 'domcontentloaded' });

    const probe = page.getByTestId('ebajra-motion-probe-up');
    await expect(probe, 'The probe was never inserted, so this test proved nothing.').toBeAttached();

    await expect
      .poll(
        () => page.evaluate((gateClass) => document.documentElement.classList.contains(gateClass), MOTION_GATE_CLASS),
        {
          message:
            `<html> still carries .${MOTION_GATE_CLASS} well after the ${MOTION_WATCHDOG_MS}ms ` +
            'watchdog should have fired, with the motion script blocked. Every element with ' +
            'data-ebajra-reveal is invisible and stays that way — the storefront is hiding its ' +
            'own products. Check the setTimeout in the inline bootstrap in layout/theme.liquid.',
          timeout: MOTION_WATCHDOG_MS * 3,
        },
      )
      .toBe(false);

    /* Read the observer BEFORE touching the class ourselves below, so the two
       cannot be confused. */
    const record = await page.evaluate(
      () =>
        (window as unknown as { __ebajraGateRecord?: { addedAt: number | null; removedAt: number | null } })
          .__ebajraGateRecord,
    );
    expect(
      record?.addedAt,
      'The gate class was never applied, so nothing was ever hidden and this run proved ' +
        'nothing about releasing it.',
    ).not.toBeNull();

    const heldFor = (record!.removedAt ?? 0) - (record!.addedAt ?? 0);
    expect(
      heldFor,
      `The gate class was released after ${Math.round(heldFor)}ms, sooner than the ` +
        `${MOTION_WATCHDOG_MS}ms watchdog can fire — so something else released it and the ` +
        'watchdog itself is still unproven. With ebajra-motion.js blocked it should be the ' +
        'only remaining path.',
    ).toBeGreaterThanOrEqual(MOTION_WATCHDOG_MS * 0.8);

    await expect(probe, 'The reveal target is not visible after the watchdog released the page.').toBeVisible();
    expect(
      await probe.evaluate((el) => getComputedStyle(el).opacity),
      'The gate class is gone but the reveal target is still transparent — something other ' +
        'than html.ebajra-motion is hiding it, which is exactly the state the gate exists to ' +
        'make impossible.',
    ).toBe('1');

    /* Finally, prove the release was worth something: put the gate back and
       confirm the stylesheet really does hide this element. Without this the
       assertions above would pass just as happily on a page where
       ebajra-motion.css never loaded and nothing was ever at risk. */
    const hiddenWhileGated = await probe.evaluate((el, gateClass) => {
      document.documentElement.classList.add(gateClass);
      return getComputedStyle(el).opacity;
    }, MOTION_GATE_CLASS);
    expect(
      hiddenWhileGated,
      `With .${MOTION_GATE_CLASS} on <html>, [data-ebajra-reveal] does not compute to opacity 0. ` +
        'The reveal mechanism is not loaded on this page, so the release measured above ' +
        'demonstrates nothing. Check that layout/theme.liquid links ebajra-motion.css.',
    ).toBe('0');
  });

  test('a missing vendor bundle releases the page and never reports motion ready', async ({ page }) => {
    /* The other half of the failsafe: assets/ebajra-motion.js DOES run here,
       finds no window.EbajraVendor, and must release the page itself rather
       than leave it hidden until the watchdog notices — the difference between
       content appearing at once and appearing 2.5s late, which is long enough
       for a customer to leave.

       We do not assert that it beat the watchdog by the clock: ebajra-motion.js
       is a deferred script, so on a slow storefront it can legitimately execute
       after the 2500ms timer. What is asserted instead is the fact that makes
       the ordering safe either way — it must never claim readiness it does not
       have, because the watchdog disarms itself on that flag. */
    await page.route('**/vendor-motion-lenis.min.js*', (route) => route.abort());
    await installMotionProbes(page, ['up']);

    await page.goto('/', { waitUntil: 'domcontentloaded' });

    await expect
      .poll(
        () => page.evaluate((gateClass) => document.documentElement.classList.contains(gateClass), MOTION_GATE_CLASS),
        {
          message:
            `<html> still carries .${MOTION_GATE_CLASS} with the vendor bundle blocked. ` +
            'assets/ebajra-motion.js must remove it as soon as it finds no window.EbajraVendor ' +
            'rather than leaving the page hidden until the watchdog notices.',
          timeout: MOTION_WATCHDOG_MS * 3,
        },
      )
      .toBe(false);

    const ready = await page.evaluate(
      () => (window as unknown as { __ebajraMotionReady?: boolean }).__ebajraMotionReady,
    );
    expect(
      ready,
      'window.__ebajraMotionReady was set even though the vendor bundle never loaded. The ' +
        'watchdog trusts that flag to mean "motion initialised"; setting it without a working ' +
        'vendor disarms the failsafe.',
    ).toBeFalsy();

    expect(
      await page.getByTestId('ebajra-motion-probe-up').evaluate((el) => getComputedStyle(el).opacity),
      'The reveal target is still transparent after the motion script gave up.',
    ).toBe('1');
  });
});
