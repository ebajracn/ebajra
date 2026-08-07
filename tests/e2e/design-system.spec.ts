/**
 * ════════════════════════════════════════════════════════════════════════
 * design-system.spec.ts  —  @static
 * ════════════════════════════════════════════════════════════════════════
 *
 * These tests read the design system OFF DISK and assert the contract holds.
 * No browser, no storefront, no `shopify theme dev`. They run everywhere,
 * every time, in milliseconds — which is the point: the contract they guard
 * is the one thing that must never quietly drift.
 *
 * Why a static test at all, when styleguide.spec.ts checks the rendered
 * result? Because the two fail differently and both failures are useful:
 *
 *   • A runtime test tells you "this button is transparent".
 *   • This test tells you "line 214 of ebajra-primitives.css writes
 *     `color: var(--ebajra-text)` without rgb(), which is why".
 *
 * And this one still runs when the store is unreachable, which is most of
 * the time on a laptop.
 *
 * This is the whole @static lane: playwright.config.ts gives this file its own
 * viewport-less `contract` project and excludes it from the six responsive
 * ones, so a broken contract fails once with one message.
 *
 * THE BUG THIS FILE EXISTS FOR
 * ----------------------------
 * Dawn stores colours as raw "R,G,B" triplets (`--color-foreground: 18,18,18`)
 * so consumers can compose alpha at the point of use. Our tokens preserve that.
 * So `color: var(--ebajra-text)` computes to `color: 18,18,18` — not a colour,
 * silently dropped by the parser, no console warning, the element inherits
 * instead and looks *almost* right. It is the single most expensive mistake
 * available in this codebase, and it is trivially detectable in source.
 */

import { test, expect } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { describeStatic, listThemeFiles, readThemeFile, repoRoot, themeFilePath } from './helpers/storefront';

const TOKENS_PATH = 'snippets/ebajra-tokens.liquid';
const PRIMITIVES_PATH = 'assets/ebajra-primitives.css';
const MOTION_CSS_PATH = 'assets/ebajra-motion.css';
const VENDOR_BUILD_SCRIPT = 'scripts/build-vendor.mjs';
const VENDOR_BUNDLE_PATH = 'assets/vendor-motion-lenis.min.js';

const tokensSource = readThemeFile(TOKENS_PATH);
const primitivesSource = readThemeFile(PRIMITIVES_PATH);

/* ══════════════════════════════════════════════════════════════════════
   PARSING
   ══════════════════════════════════════════════════════════════════════
   Every check below runs on comment-stripped source. Both of these files
   are heavily commented — and the comments legitimately *name* the very
   things we are asserting are absent (`--corner-radius`, `#1a1a1a`), so a
   naive scan would report the documentation as the violation.
   ══════════════════════════════════════════════════════════════════════ */

/**
 * Blank out comments IN PLACE — every removed character becomes a space, and
 * newlines are kept.
 *
 * Deleting them instead would shorten the file, and every line number in every
 * failure message below is derived from an offset into this string. With a
 * 90-line header comment in snippets/ebajra-tokens.liquid, deletion sends the
 * reader roughly 100 lines away from the declaration the message is about,
 * which is worse than giving no line at all. Blanking keeps offsets and line
 * numbers identical to the real file.
 */
function stripComments(source: string): string {
  const blank = (match: string) => match.replace(/[^\n]/g, ' ');
  return (
    source
      /* Liquid block comments, both whitespace-control forms. */
      .replace(/\{%-?\s*comment\s*-?%\}[\s\S]*?\{%-?\s*endcomment\s*-?%\}/g, blank)
      /* CSS / JS block comments. */
      .replace(/\/\*[\s\S]*?\*\//g, blank)
      /* HTML comments. */
      .replace(/<!--[\s\S]*?-->/g, blank)
      /* Liquid inline comments: {% # like this %} */
      .replace(/\{%-?\s*#[^%]*-?%\}/g, blank)
  );
}

type Declaration = { name: string; value: string; line: number; index: number };

/** Custom-property declarations (`--name: value;`) with their line numbers. */
function customProperties(source: string): Declaration[] {
  const clean = stripComments(source);
  const out: Declaration[] = [];
  const re = /(--[a-z0-9-]+)\s*:\s*([^;{}]+);/gi;
  for (const match of clean.matchAll(re)) {
    out.push({
      name: match[1],
      value: match[2].replace(/\s+/g, ' ').trim(),
      line: lineOf(clean, match.index ?? 0),
      index: match.index ?? 0,
    });
  }
  return out;
}

function lineOf(source: string, index: number): number {
  return source.slice(0, index).split('\n').length;
}

/** A map of declaration name → value, last declaration wins (as in CSS). */
function tokenMap(source: string): Map<string, Declaration> {
  const map = new Map<string, Declaration>();
  for (const decl of customProperties(source)) map.set(decl.name, decl);
  return map;
}

/* ══════════════════════════════════════════════════════════════════════
   WHAT GETS SCANNED
   ══════════════════════════════════════════════════════════════════════
   Every stylesheet we author, discovered by glob rather than named.

   The rules below ("every styled class is ebajra-prefixed", "no literal
   colours", "only Dawn breakpoints") are theme-wide contracts, so they have to
   see every file that ships. assets/ebajra-motion.css is linked from
   layout/theme.liquid and loads on every page; when this list was two
   hardcoded paths it was scanned by nothing, and so was every future
   assets/ebajra-*.css.

   NOT scanned: the {% style %} block inside sections/ebajra-styleguide.liquid.
   That is the styleguide's own chrome (.ebajra-sg-*), a page that exists to
   display the design system rather than a part of it. Its classes are
   deliberately outside the class API and holding them to it would mean either
   a permanent allowlist or growing the API with things no product page uses.
   ══════════════════════════════════════════════════════════════════════ */

type Stylesheet = { path: string; source: string; clean: string };

const STYLESHEETS: Stylesheet[] = listThemeFiles('assets', /^ebajra-[\w-]*\.css$/).flatMap((path) => {
  const source = readThemeFile(path);
  return source === null ? [] : [{ path, source, clean: stripComments(source) }];
});

/* ══════════════════════════════════════════════════════════════════════
   THE CONTRACT — mirrored from snippets/ebajra-tokens.liquid's own docs.
   If a value changes there, this list is the deliberate second signature
   that says the change was intended.
   ══════════════════════════════════════════════════════════════════════ */

/**
 * Colour tokens. Every one of these is a raw R,G,B TRIPLET and must be
 * wrapped at the point of use.
 *
 * These ten are also the SCHEME colours — the ones re-declared per
 * `.color-<id>` — which is what makes them the taint seeds for the two
 * propagation tests below. The brand constants (--ebajra-brand-gold/-green/
 * -cream) are triplets too, but they are scheme-INDEPENDENT by design: the
 * gold hairline is the same gold on a white section and on a green one.
 */
const COLOUR_TOKENS = [
  'surface',
  'surface-contrast',
  'text',
  'accent',
  'on-accent',
  'accent-secondary',
  'on-accent-secondary',
  'link',
  'shadow',
  'status',
];

const COLOUR_TOKEN_PROPERTIES = COLOUR_TOKENS.map((name) => `--ebajra-${name}`);

/**
 * Composite tokens that are BUILT from a colour token and must therefore be
 * emitted per scheme. Listed so the taint propagation below has something
 * known to find: an empty offender list only means something if the machinery
 * that produces it demonstrably works.
 */
const SCHEME_DEPENDENT_COMPOSITES = [
  '--ebajra-border',
  '--ebajra-border-strong',
  '--ebajra-elevation-1',
  '--ebajra-elevation-2',
  '--ebajra-elevation-3',
  '--ebajra-elevation-4',
  '--ebajra-focus-ring',
];

const ALPHA_RAMP: Record<string, string> = {
  '--ebajra-alpha-strong': '1',
  '--ebajra-alpha-default': '0.75',
  '--ebajra-alpha-muted': '0.62',
  '--ebajra-alpha-subtle': '0.38',
  '--ebajra-alpha-border': '0.15',
  '--ebajra-alpha-border-strong': '0.35',
  '--ebajra-alpha-scrim': '0.55',
  '--ebajra-alpha-hover-wash': '0.06',
  '--ebajra-alpha-press-wash': '0.12',
};

/* Base-10 half-steps, NOT an 8-point scale. Dawn sets html{font-size:62.5%},
   so 1rem = 10px and the theme's four most-used values are 1/1.5/2/3rem. */
const SPACE_SCALE: Record<string, string> = {
  '--ebajra-space-3xs': '0.2rem',
  '--ebajra-space-2xs': '0.4rem',
  '--ebajra-space-xs': '0.6rem',
  '--ebajra-space-sm': '0.8rem',
  '--ebajra-space-md': '1rem',
  '--ebajra-space-lg': '1.5rem',
  '--ebajra-space-xl': '2rem',
  '--ebajra-space-2xl': '3rem',
  '--ebajra-space-3xl': '4rem',
  '--ebajra-space-4xl': '5rem',
  '--ebajra-space-5xl': '7rem',
};

const TYPE_SCALE: Record<string, string> = {
  '--ebajra-text-size-2xs': '1.1rem',
  '--ebajra-text-size-xs': '1.2rem',
  '--ebajra-text-size-sm': '1.4rem',
  '--ebajra-text-size-md': '1.5rem',
  '--ebajra-text-size-lg': '1.6rem',
  '--ebajra-text-size-xl': '1.8rem',
};

/**
 * Custom properties that ALREADY EXIST in Dawn and must never be redefined.
 *
 * These are not style-guide preferences, they are live traps:
 *
 *   --font-size / --letter-spacing  component-rating.css stores UNITLESS
 *       numbers in these and computes `calc(var(--font-size) * 1rem)`.
 *       Declaring a length here turns star ratings into garbage — silently,
 *       because calc() with bad units just drops the declaration.
 *
 *   --corner-radius  component-complementary-products.css:110 REFERENCES this
 *       while nothing defines it, so that rule is currently invalid and
 *       dropped. Define it and a dead rule ACTIVATES, changing rendering
 *       somewhere that has nothing to do with your change.
 *
 *   --color-button-label, --color-secondary-button-label,
 *   --color-soldout-badge, --color-soldout-badge-label  same hazard, from
 *       template-giftcard.css.
 *
 * The `ebajra-` prefix makes all of it impossible. This test is the guard.
 */
const FORBIDDEN_PROPERTY_NAMES = [
  '--font-size',
  '--letter-spacing',
  '--corner-radius',
  '--color-button-label',
  '--color-secondary-button-label',
  '--color-soldout-badge',
  '--color-soldout-badge-label',
];

/** Dawn's real, measured breakpoints. max-width forms are (breakpoint - 1). */
const CANONICAL_BREAKPOINTS = [750, 990, 1200, 1400];
const ALLOWED_BREAKPOINT_PX = new Set([...CANONICAL_BREAKPOINTS, ...CANONICAL_BREAKPOINTS.map((b) => b - 1)]);

/** The fixed class API. Base names only — parts (__x) and modifiers (--x) vary. */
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
  /* Typography utilities. `display` only ever appears with a size modifier
     (--sm/--md/--lg/--xl); `eyebrow` and `rule-gold` are the two ends of the
     brand signature — tight display type against very wide uppercase labels,
     and the gold hairline. */
  'display',
  'eyebrow',
  'rule-gold',
];

/**
 * eBajra classes that are STATE, not components, and so are outside the class
 * API on purpose.
 *
 * `.ebajra-motion` is the gate class only JavaScript can add. Everything in
 * assets/ebajra-motion.css that hides content is scoped to it, and a watchdog
 * in layout/theme.liquid strips it if the motion script never reports ready —
 * which is what stops a JS failure from leaving the page permanently blank.
 * It lives on <html>; it is never something you put on a component.
 */
const EBAJRA_STATE_CLASSES = ['ebajra-motion'];

/**
 * Third-party class names we are not free to rename.
 *
 * Lenis writes `.lenis`, `.lenis-smooth` and `.lenis-stopped` onto <html>
 * itself, and its required host styles are inlined into
 * assets/ebajra-motion.css so the theme ships one asset request fewer. Styling
 * them is not "fighting Dawn" — nothing upstream owns them, and the library
 * would not read a renamed class. Everything else must still be ebajra-prefixed.
 */
const VENDOR_CLASS_PATTERN = /^lenis(?:-|$)/;

/** Modifiers the API promises. Absence means a documented variant is missing. */
const REQUIRED_MODIFIERS = [
  'ebajra-button--primary',
  'ebajra-button--secondary',
  'ebajra-button--ghost',
  'ebajra-button--sm',
  'ebajra-button--lg',
  'ebajra-button--full',
  'ebajra-button--loading',
  'ebajra-icon-button--sm',
  'ebajra-icon-button--lg',
  'ebajra-icon-button--round',
  'ebajra-field--invalid',
  'ebajra-field--disabled',
  'ebajra-card--interactive',
  'ebajra-card--flush',
  'ebajra-surface--raised',
  'ebajra-surface--sunken',
  'ebajra-surface--bordered',
  'ebajra-badge--solid',
  'ebajra-badge--outline',
  'ebajra-badge--sm',
];

/** Parts the API promises. */
const REQUIRED_PARTS = [
  'ebajra-field__label',
  'ebajra-field__control',
  'ebajra-field__input',
  'ebajra-field__hint',
  'ebajra-field__error',
  'ebajra-card__media',
  'ebajra-card__body',
  'ebajra-card__title',
  'ebajra-card__text',
  'ebajra-card__footer',
];

/* ══════════════════════════════════════════════════════════════════════
   PRESENCE
   ══════════════════════════════════════════════════════════════════════ */

/**
 * These two tests carry NO beforeEach hook, and that is the whole point.
 *
 * Playwright runs a suite's hooks before every test in it, declaration order
 * included. So a `test.skip(source === null, …)` hook in the same describe as
 * the "does this file exist?" test skips the very test whose job is to fail
 * loudly: delete assets/ebajra-primitives.css and the run reports skips and
 * exits 0, with the entire component layer unverified. Keeping the existence
 * checks in their own hook-free suite is what makes the guarded suites below
 * safe to guard.
 */
describeStatic('the design system is present on disk', () => {
  test('the token layer exists and is rendered by the layout', async () => {
    expect(
      tokensSource,
      `${TOKENS_PATH} is missing. It is the single source of truth for every ` +
        'visual decision in this theme; nothing downstream can be verified without it.',
    ).not.toBeNull();

    /* A token layer that is never rendered is an elaborate no-op. It has to be
       emitted AFTER Dawn's own scheme loop so our aliases can reference it. */
    const layout = readThemeFile('layout/theme.liquid');
    expect(layout, 'layout/theme.liquid is missing').not.toBeNull();
    expect(
      layout!,
      "layout/theme.liquid never renders 'ebajra-tokens'. The token layer would " +
        'be dead code and every --ebajra-* reference on the page would resolve to nothing.',
    ).toMatch(/render\s+'ebajra-tokens'/);
  });

  test('the primitives stylesheet exists and the stylesheet sweep found it', async () => {
    expect(
      primitivesSource,
      `${PRIMITIVES_PATH} not found (looked in ${themeFilePath(PRIMITIVES_PATH)}). ` +
        'It is where the class API (.ebajra-button, .ebajra-card, …) is defined; ' +
        'without it the token layer has no consumers and every UI test below is meaningless.',
    ).not.toBeNull();

    /* The sweep is a glob, so an empty result is the new way for every
       stylesheet contract below to pass without examining anything. */
    expect(
      STYLESHEETS.map((sheet) => sheet.path),
      'The assets/ebajra-*.css sweep came back without the primitives stylesheet, so every ' +
        'stylesheet contract below would examine an empty set and pass. Check listThemeFiles() ' +
        'and the repo-root landmark search in tests/e2e/helpers/storefront.ts.',
    ).toContain(PRIMITIVES_PATH);
  });
});

/* ══════════════════════════════════════════════════════════════════════
   TOKEN LAYER
   ══════════════════════════════════════════════════════════════════════ */

describeStatic('design tokens — snippets/ebajra-tokens.liquid', () => {
  test('every colour token is a Dawn triplet reference, never a literal', async () => {
    const tokens = tokenMap(tokensSource ?? '');

    for (const property of COLOUR_TOKEN_PROPERTIES) {
      const decl = tokens.get(property);

      expect(
        decl,
        `${property} is not declared in ${TOKENS_PATH}. It is part of the published ` +
          'token contract, so any consumer using it resolves to nothing and inherits instead.',
      ).toBeTruthy();

      /* Must alias one of Dawn's scheme variables. Those hold "R,G,B" triplets,
         which is what lets consumers compose alpha: rgba(var(--ebajra-text), .62). */
      expect(
        decl!.value,
        `${property} = "${decl!.value}" (${TOKENS_PATH}:${decl!.line}). Colour tokens must ` +
          'alias a Dawn scheme variable such as var(--color-foreground) so the merchant ' +
          'still controls their palette from the Theme Editor, and so the value stays a ' +
          'raw R,G,B triplet that rgb()/rgba() can consume.',
      ).toMatch(/^var\(\s*--color-[a-z-]+\s*\)$/);

      /* Belt and braces: a literal would defeat both the merchant control and
         the triplet convention at once. */
      expect(
        decl!.value,
        `${property} contains a literal colour (${TOKENS_PATH}:${decl!.line}). A hardcoded ` +
          'colour is a pixel the merchant can no longer change.',
      ).not.toMatch(/#[0-9a-f]{3,8}\b|\b(?:rgb|hsl)a?\(|\b(?:black|white|red|green|blue|grey|gray)\b/i);
    }
  });

  test('colour tokens are declared per colour scheme, not once on :root', async () => {
    /* WHY THIS EXISTS
       A custom property's var() references are substituted at computed-value
       time ON THE ELEMENT WHERE THE PROPERTY IS DECLARED; descendants inherit
       the already-substituted result. So `:root { --ebajra-text: var(--color-foreground) }`
       freezes against the root scheme, and a section wrapped in .color-scheme-3
       silently keeps the wrong colour. The fix is to re-declare inside every
       .color-<id> block, which is what the {% for scheme %} loop does.
       This test proves nobody has "simplified" it back into :root. */
    const { loopBody } = schemeLoop();

    for (const property of COLOUR_TOKEN_PROPERTIES) {
      expect(
        loopBody,
        `${property} is declared outside the settings.color_schemes loop. It will compute ` +
          'once against the root scheme and then never change, so sections using another ' +
          'colour scheme render the wrong colour — silently.',
      ).toContain(`${property}:`);
    }
  });

  test('every token that resolves to a colour is declared inside the scheme loop', async () => {
    /* ⚠ THE INVARIANT BEHIND follow:audit TOKEN-003, asserted directly.
       The test above checks the ten seed colours by name. This one checks
       everything BUILT from them, which is where the bug actually shipped:
       --ebajra-border and --ebajra-elevation-* look like constants ("a width,
       a blur radius, an alpha") and were parked on :root with the other
       numbers. They are not constants. Each contains a var() naming a colour
       token, that reference is substituted on the DECLARING element, and a
       card inside a dark-green section therefore drew a light-scheme border
       and cast a light-scheme shadow. Nothing errors. Nothing warns.

       Taint propagates — a token built from a tainted token is tainted too —
       so this iterates to a fixed point instead of checking one level.

       NOTE the difference from the triplet test in the stylesheet suite below,
       because conflating the two is an easy "simplification" to make and both
       become wrong: THAT one only follows UNWRAPPED references, because
       rgba(var(--ebajra-text), .15) is a colour and not a triplet. THIS one
       follows every reference, wrapped or not, because wrapping changes what
       the value IS but not WHERE it is substituted. */
    const { clean, loopStart, loopEnd } = schemeLoop();
    const declarations = customProperties(tokensSource ?? '');

    const tainted = new Set(COLOUR_TOKEN_PROPERTIES);
    for (let pass = 0; pass <= declarations.length; pass++) {
      let grew = false;
      for (const decl of declarations) {
        if (tainted.has(decl.name)) continue;
        for (const name of tainted) {
          /* `(?![\w-])` not `\b`: a word boundary matches between "border" and
             the "-" of "--ebajra-border-w", so `\b` would make every token a
             prefix match for its longer siblings and taint the whole file. */
          if (new RegExp(String.raw`var\(\s*${name}(?![\w-])`).test(decl.value)) {
            tainted.add(decl.name);
            grew = true;
            break;
          }
        }
      }
      if (!grew) break;
    }

    /* An empty offender list is only worth anything if the propagation above
       demonstrably found something. */
    const missedComposites = SCHEME_DEPENDENT_COMPOSITES.filter((name) => !tainted.has(name));
    expect(
      missedComposites,
      `Known colour-carrying token(s) were NOT detected as scheme-dependent, so this test can ` +
        'no longer prove anything about the ones it did not list. Either the parser stopped ' +
        'seeing declarations in ' +
        `${TOKENS_PATH}, or these tokens were renamed and SCHEME_DEPENDENT_COMPOSITES needs ` +
        'updating to match.',
    ).toEqual([]);

    const offenders = declarations
      .filter((decl) => tainted.has(decl.name))
      .filter((decl) => !COLOUR_TOKEN_PROPERTIES.includes(decl.name))
      .filter((decl) => decl.index < loopStart || decl.index > loopEnd)
      .map((decl) => `${TOKENS_PATH}:${lineOf(clean, decl.index)}  ${decl.name}: ${decl.value}`);

    expect(
      [...new Set(offenders)],
      'Token(s) that resolve to a colour but are declared outside the ' +
        '{% for scheme in settings.color_schemes %} loop. Their var() references substitute ' +
        'against the ROOT scheme and freeze there, so every section set to another scheme ' +
        'silently renders the wrong colour. Move the declaration into the loop; only the ' +
        'purely numeric inputs (--ebajra-border-w, --ebajra-focus-ring-w, ' +
        '--ebajra-focus-ring-offset) belong on :root.',
    ).toEqual([]);
  });

  test('the alpha ramp holds its documented, accessibility-derived values', async () => {
    /* These are not taste. Black on white at alpha a gives:
         1.00 → 21:1   0.75 → 9.7:1   0.62 → 6.0:1 (AA floor for body text)
         0.50 → 4.0:1 (FAILS AA)      0.38 → 2.5:1 (non-text only)
       Nudging --ebajra-alpha-muted down is how a theme quietly becomes
       inaccessible, so the value is pinned. */
    const tokens = tokenMap(tokensSource ?? '');

    for (const [property, expected] of Object.entries(ALPHA_RAMP)) {
      const decl = tokens.get(property);
      expect(decl, `${property} is missing from ${TOKENS_PATH}`).toBeTruthy();
      expect(
        decl!.value,
        `${property} = "${decl!.value}", expected "${expected}" (${TOKENS_PATH}:${decl!.line}). ` +
          'The alpha ramp is derived from WCAG contrast maths; changing a value here ' +
          'changes the contrast of everything downstream at once.',
      ).toBe(expected);
    }

    /* The floor for body text. Below 0.62 the copy fails AA on white. */
    expect(
      Number(tokens.get('--ebajra-alpha-muted')!.value),
      'Body text must never go below --ebajra-alpha-muted (0.62 = 6:1 on white).',
    ).toBeGreaterThanOrEqual(0.62);
  });

  test('the spacing scale is the measured base-10 half-step scale', async () => {
    /* Because 1rem = 10px here, a conventional 8-point scale would be actively
       wrong: it contains none of 1rem/1.5rem/2rem/3rem, the theme's four most
       used values (160/139/113/66 uses). New code must match old code. */
    const tokens = tokenMap(tokensSource ?? '');

    for (const [property, expected] of Object.entries(SPACE_SCALE)) {
      const decl = tokens.get(property);
      expect(decl, `${property} is missing from ${TOKENS_PATH}`).toBeTruthy();
      expect(
        decl!.value,
        `${property} = "${decl!.value}", expected "${expected}" (${TOKENS_PATH}:${decl!.line}). ` +
          'The scale was measured from the theme, not invented — drifting from it means ' +
          'new components stop lining up with the 90% of the theme we did not write.',
      ).toBe(expected);
    }
  });

  test('the type scale and control geometry hold their documented values', async () => {
    const tokens = tokenMap(tokensSource ?? '');

    for (const [property, expected] of Object.entries(TYPE_SCALE)) {
      const decl = tokens.get(property);
      expect(decl, `${property} is missing from ${TOKENS_PATH}`).toBeTruthy();
      expect(decl!.value, `${property} = "${decl!.value}", expected "${expected}"`).toBe(expected);
    }

    /* 4.4rem = 44px = WCAG 2.1 SC 2.5.5 (Enhanced) target size, and also
       Apple's and Google's minimum. Every control inherits it, so an
       accessible hit area is the DEFAULT rather than something to remember. */
    const controlHeight = tokens.get('--ebajra-control-h');
    expect(controlHeight, '--ebajra-control-h is missing').toBeTruthy();
    expect(
      controlHeight!.value,
      `--ebajra-control-h = "${controlHeight!.value}", expected "4.4rem" (= 44px, the WCAG ` +
        '2.1 AA Enhanced target size). Lowering it lowers the hit area of every control at once.',
    ).toBe('4.4rem');
  });

  test('the z-index scale is strictly ascending', async () => {
    /* An unnamed z-index is how you end up with `z-index: 99999`. The scale is
       only useful if the order matches the name — a drawer above a modal, or a
       toast under the scrim, is a bug you debug visually for an hour. */
    const order = ['base', 'raised', 'sticky', 'header', 'dropdown', 'scrim', 'drawer', 'modal', 'toast', 'tooltip'];
    const tokens = tokenMap(tokensSource ?? '');

    let previous = -Infinity;
    let previousName = '(start)';
    for (const layer of order) {
      const property = `--ebajra-z-${layer}`;
      const decl = tokens.get(property);
      expect(decl, `${property} is missing from ${TOKENS_PATH}`).toBeTruthy();

      const value = Number(decl!.value);
      expect(Number.isFinite(value), `${property} = "${decl!.value}" is not a number`).toBe(true);
      expect(
        value,
        `${property} (${value}) must sit above ${previousName} (${previous}). The layering ` +
          'scale is documented in that order and components rely on it.',
      ).toBeGreaterThan(previous);

      previous = value;
      previousName = property;
    }
  });

  test('no Dawn custom property is shadowed, and every token is ebajra-prefixed', async () => {
    const declarations = customProperties(tokensSource ?? '');

    for (const forbidden of FORBIDDEN_PROPERTY_NAMES) {
      const hit = declarations.find((d) => d.name === forbidden);
      expect(
        hit,
        hit
          ? `${TOKENS_PATH}:${hit.line} declares ${forbidden}, which ALREADY EXISTS in Dawn. ` +
              'Redefining it does not raise an error — it silently breaks (or silently ' +
              'activates) unrelated upstream CSS. Prefix it: --ebajra-…'
          : '',
      ).toBeUndefined();
    }

    const unprefixed = declarations.filter((d) => !d.name.startsWith('--ebajra-'));
    expect(
      unprefixed.map((d) => `${TOKENS_PATH}:${d.line} ${d.name}`),
      'Every token we author must be --ebajra- prefixed. Dawn already defines 200+ custom ' +
        'properties and collisions there fail silently rather than loudly.',
    ).toEqual([]);
  });

  test('the token layer only reflows at Dawn breakpoints', async () => {
    const clean = stripComments(tokensSource ?? '');
    const offenders: string[] = [];

    for (const media of clean.matchAll(/@media[^{]+\{/g)) {
      for (const px of media[0].matchAll(/(\d+(?:\.\d+)?)px/g)) {
        const value = parseFloat(px[1]);
        if (!ALLOWED_BREAKPOINT_PX.has(value)) {
          offenders.push(`${TOKENS_PATH}:${lineOf(clean, media.index ?? 0)} → ${value}px`);
        }
      }
    }

    expect(
      offenders,
      'Non-canonical breakpoint(s). Dawn reflows at 750px (195 uses) and 990px (61 uses), ' +
        'with 1200/1400px for page-width tiers. A layout that reflows at some other width ' +
        'creates an intermediate state nobody designed and nobody tests.',
    ).toEqual([]);
  });
});

/** The bounds of the `{% for scheme in settings.color_schemes %}` block. */
function schemeLoop(): { clean: string; loopStart: number; loopEnd: number; loopBody: string } {
  const clean = stripComments(tokensSource ?? '');

  const loopStart = clean.search(/\{%-?\s*for\s+scheme\s+in\s+settings\.color_schemes/);
  expect(
    loopStart,
    `${TOKENS_PATH} no longer loops over settings.color_schemes. Colour tokens declared ` +
      'once on :root freeze against the root scheme and break every non-default ' +
      'colour-scheme section on the site, with no error anywhere.',
  ).toBeGreaterThan(-1);

  const loopEnd = clean.indexOf('endfor', loopStart);
  return { clean, loopStart, loopEnd, loopBody: clean.slice(loopStart, loopEnd) };
}

/* ══════════════════════════════════════════════════════════════════════
   STYLESHEETS — every assets/ebajra-*.css we ship
   ══════════════════════════════════════════════════════════════════════ */

describeStatic('stylesheets — assets/ebajra-*.css', () => {
  test.beforeEach(() => {
    test.skip(
      primitivesSource === null,
      `${PRIMITIVES_PATH} is missing — see the failing "the primitives stylesheet exists" ` +
        'test in the "the design system is present on disk" suite.',
    );
  });

  test('contains no literal colours', async () => {
    /* Every colour must resolve, transitively, to a Shopify theme setting.
       A literal is a pixel the merchant can no longer control from the Theme
       Editor, and it will not follow their palette or their dark scheme. */
    const offenders: string[] = [];

    const COLOUR_PROPERTY =
      /(^|[\s;{])(color|background|background-color|border(?:-(?:top|right|bottom|left|block|inline))?(?:-color)?|outline(?:-color)?|fill|stroke|box-shadow|text-shadow|caret-color|accent-color|--[\w-]*colou?r[\w-]*)\s*:\s*([^;{}]+)/gi;

    for (const sheet of STYLESHEETS) {
      for (const match of sheet.clean.matchAll(COLOUR_PROPERTY)) {
        const [, lead, property, value] = match;
        /* The match starts on the whitespace BEFORE the property — usually the
           previous line's newline — so skip it before resolving the line. */
        const line = lineOf(sheet.clean, (match.index ?? 0) + lead.length);

        const literals = [
          ...value.matchAll(/#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})\b/gi),
          /* rgb()/hsl() that does NOT contain a var() is a hardcoded colour. */
          ...value.matchAll(/\b(?:rgb|hsl)a?\(\s*(?![^)]*var\()[^)]*\)/gi),
          ...value.matchAll(
            /(?<![\w-])(?:aqua|black|blue|fuchsia|gray|grey|green|lime|maroon|navy|olive|purple|red|silver|teal|white|yellow|orange|pink|brown)(?![\w-])/gi,
          ),
        ];

        for (const literal of literals) {
          offenders.push(`${sheet.path}:${line}  ${property}: … ${literal[0]} …`);
        }
      }
    }

    expect(
      offenders,
      'Literal colour(s) in eBajra CSS. Use a token — rgba(var(--ebajra-text), var(--ebajra-alpha-default)) ' +
        'or similar — so the merchant keeps control of their palette and dark schemes still work. ' +
        'Add a token to snippets/ebajra-tokens.liquid if none fits; never inline the value.',
    ).toEqual([]);
  });

  test('every colour token is wrapped in rgb()/rgba() — the triplet contract', async () => {
    /* ⚠ THE #1 BUG IN THIS CODEBASE, CAUGHT IN SOURCE.
       Colour tokens hold "18,18,18", not a colour. `color: var(--ebajra-text)`
       therefore computes to `color: 18,18,18`, which is invalid, is dropped
       without warning, and the element inherits instead. The result looks like
       a specificity problem and costs an afternoon. Here it costs one line.

       TWO CASES, AND THEY ARE NOT THE SAME:

         --ebajra-button-label: var(--ebajra-text);   ✓ still a triplet
         color: rgb(var(--ebajra-button-label));      ✓ wrapped at the point of use
         color: var(--ebajra-button-label);           ✗ invalid, silently dropped

       Assigning a triplet into another custom property is correct and useful —
       a variant sets one alias and the label, border and spinner all follow.
       So the rule is: propagate freely between custom properties, but wrap the
       moment the value reaches a real CSS property. Which means the alias set
       has to be followed transitively, or the derived name becomes a blind spot
       exactly where variants are defined. */
    /* Both files: an alias declared in the token layer and consumed in a
       stylesheet is exactly as broken, and scanning only the stylesheets left
       that path unwatched. */
    const declarations = [
      ...customProperties(tokensSource ?? ''),
      ...STYLESHEETS.flatMap((sheet) => customProperties(sheet.source)),
    ];

    /* 1. Seed with the published triplet tokens, then absorb any custom
          property whose value contains an UNWRAPPED reference to one, until
          the set stops growing.

          Unwrapped is the whole test. `--ebajra-card-edge: var(--ebajra-border-w)
          solid var(--ebajra-text)` is a triplet smuggled into a composite: the
          shorthand resolves to "0.1rem solid 18,18,18", is invalid, and the
          border silently disappears. Whereas `--ebajra-border: … rgba(var(
          --ebajra-text), .15)` is a finished colour and must NOT be tainted, or
          every legitimate `border: var(--ebajra-border)` would be reported. */
    const triplets = new Set(COLOUR_TOKEN_PROPERTIES);
    for (let pass = 0; pass <= declarations.length; pass++) {
      const unwrappedRef = unwrappedTokenPattern(triplets, '');
      let grew = false;
      for (const decl of declarations) {
        if (triplets.has(decl.name)) continue;
        if (unwrappedRef.test(decl.value)) {
          triplets.add(decl.name);
          grew = true;
        }
      }
      if (!grew) break;
    }

    /* 2. Which property is being declared at this position? Everything after
          the last `;`, `{` or `}` up to the match, split on its first colon. */
    const declaredPropertyAt = (clean: string, index: number): string => {
      const start = Math.max(
        clean.lastIndexOf(';', index),
        clean.lastIndexOf('{', index),
        clean.lastIndexOf('}', index),
      );
      const segment = clean.slice(start + 1, index);
      const colon = segment.indexOf(':');
      return colon === -1 ? '' : segment.slice(0, colon).trim();
    };

    const unwrapped = unwrappedTokenPattern(triplets, 'g');
    const offenders: string[] = [];

    for (const sheet of STYLESHEETS) {
      for (const match of sheet.clean.matchAll(unwrapped)) {
        const index = match.index ?? 0;

        /* Assignment into another custom property keeps it a triplet — allowed,
           and already accounted for by the taint set above. */
        if (declaredPropertyAt(sheet.clean, index).startsWith('--')) continue;

        const context = sheet.clean
          .slice(Math.max(0, index - 40), index + 60)
          .replace(/\s+/g, ' ')
          .trim();
        offenders.push(`${sheet.path}:${lineOf(sheet.clean, index)}  … ${context} …`);
      }
    }

    expect(
      offenders,
      'Unwrapped colour token(s) reaching a real CSS property. --ebajra-surface/-text/-accent/… ' +
        '(and anything aliased from them) are RAW "R,G,B" TRIPLETS, not colours. Write ' +
        'rgb(var(--ebajra-text)) or rgba(var(--ebajra-text), var(--ebajra-alpha-default)). ' +
        'Written bare, the declaration is invalid, is dropped silently, and the element ' +
        'inherits — which is why the bug always presents as "my CSS is not applying".',
    ).toEqual([]);
  });

  test('every --ebajra-* variable it references is actually defined', async () => {
    /* A typo'd var() is not an error. The declaration is dropped and the
       element falls back to whatever it inherited, so the page still renders
       and the mistake ships. This catches it in the file. */
    const defined = new Set<string>([
      ...customProperties(tokensSource ?? '').map((d) => d.name),
      /* Component-local knobs (--ebajra-stack-gap, --ebajra-grid-min, …) are
         legitimately defined in the stylesheets themselves. */
      ...STYLESHEETS.flatMap((sheet) => customProperties(sheet.source).map((d) => d.name)),
    ]);

    const missing = new Map<string, string>();
    for (const sheet of STYLESHEETS) {
      for (const match of sheet.clean.matchAll(/var\(\s*(--ebajra-[a-z0-9-]+)\s*(,|\))/gi)) {
        const name = match[1];
        const hasFallback = match[2] === ',';
        /* var(--x, fallback) degrades on purpose — that is a design decision,
           not a typo, so it is allowed. */
        if (hasFallback || defined.has(name)) continue;
        if (!missing.has(name)) {
          missing.set(name, `${sheet.path}:${lineOf(sheet.clean, match.index ?? 0)}  ${name}`);
        }
      }
    }

    expect(
      [...missing.values()],
      `Undefined token reference(s). Either add the token to ${TOKENS_PATH} or give the ` +
        'reference an explicit fallback. An undefined var() silently drops the whole ' +
        'declaration — the page renders, wrong, with no console output.',
    ).toEqual([]);
  });

  test('only reflows at Dawn breakpoints', async () => {
    const offenders: string[] = [];

    for (const sheet of STYLESHEETS) {
      for (const media of sheet.clean.matchAll(/@media[^{]+\{/g)) {
        for (const px of media[0].matchAll(/(\d+(?:\.\d+)?)px/g)) {
          const value = parseFloat(px[1]);
          if (!ALLOWED_BREAKPOINT_PX.has(value)) {
            offenders.push(
              `${sheet.path}:${lineOf(sheet.clean, media.index ?? 0)} → ${value}px  ` +
                `in "${media[0].replace(/\s+/g, ' ').trim()}"`,
            );
          }
        }
      }
    }

    expect(
      offenders,
      `Non-canonical breakpoint(s). Allowed: ${CANONICAL_BREAKPOINTS.map((b) => `${b}px`).join(', ')} ` +
        `(min-width) or ${CANONICAL_BREAKPOINTS.map((b) => `${b - 1}px`).join(', ')} (max-width). ` +
        'Reflowing out of step with the rest of the theme produces an intermediate layout ' +
        'that nobody designed — and that the responsive projects in playwright.config.ts ' +
        'deliberately do not sample.',
    ).toEqual([]);
  });

  test('never removes a focus outline without providing another indicator', async () => {
    /* Removing the outline is sometimes right (the token layer ships a much
       better two-layer ring). Removing it and providing nothing strands every
       keyboard user, who now cannot see where they are on the page.

       What counts as a replacement is deliberately narrow. A background or a
       border in the same block proves nothing: almost every declaration block
       has one, and `.ebajra-button:focus-visible { outline: none;
       background-color: rgb(var(--ebajra-accent)) }` — the button's own resting
       colour — would sail through while giving a keyboard user no indicator at
       all. Only something that IS a focus treatment counts. */
    const offenders: string[] = [];

    for (const sheet of STYLESHEETS) {
      const lines = sheet.clean.split(/\r?\n/);

      lines.forEach((text, index) => {
        if (!/outline\s*:\s*(none|0)\s*(?:;|$)/.test(text)) return;

        /* Scan the enclosing declaration block for a replacement indicator. */
        let blockStart = index;
        for (let j = index; j >= 0 && index - j < 60; j--) {
          if (lines[j].includes('{')) {
            blockStart = j;
            break;
          }
        }
        let blockEnd = index;
        for (let j = index; j < lines.length && j - index < 60; j++) {
          if (lines[j].includes('}')) {
            blockEnd = j;
            break;
          }
        }
        const block = lines.slice(blockStart, blockEnd + 1).join('\n');

        const hasReplacement =
          /box-shadow\s*:(?!\s*none)/.test(block) ||
          /--ebajra-focus-ring(?![\w-])/.test(block) ||
          /outline(?:-width)?\s*:[^;}]*\d+(?:\.\d+)?(?:px|rem|em)/.test(block) ||
          /:focus:not\(:focus-visible\)/.test(block);

        if (!hasReplacement) {
          offenders.push(`${sheet.path}:${index + 1}  ${text.trim()}`);
        }
      });
    }

    expect(
      offenders,
      'outline:none with no replacement focus indicator in the same block. Either keep the ' +
        'outline, apply box-shadow: var(--ebajra-focus-ring), re-declare an outline with a ' +
        'width, or scope the removal to :focus:not(:focus-visible) so it only affects mouse users.',
    ).toEqual([]);
  });

  test('honours prefers-reduced-motion', async () => {
    /* The token layer documents that the primitives stylesheet zeroes the
       duration tokens under this query — one place, instead of every
       component remembering. If that block disappears, motion silently comes
       back for users who asked for none (WCAG 2.3.3). */
    expect(
      stripComments(primitivesSource ?? ''),
      'No @media (prefers-reduced-motion: reduce) block. Motion must be disabled globally ' +
        'by zeroing the --ebajra-duration-* tokens, not per component.',
    ).toMatch(/@media[^{]*prefers-reduced-motion\s*:\s*reduce/);
  });

  test('never hides content without the html.ebajra-motion gate', async () => {
    /* ⚠ THE FAILSAFE THAT KEEPS A JS FAILURE FROM BLANKING THE STORE.
       Entrance animations need their targets to start invisible. Written the
       obvious way — `[data-ebajra-reveal] { opacity: 0 }` — the page renders
       permanently empty if the script 404s, is blocked by an extension, or
       throws on an old engine. The HTML is right there; nobody can see it.

       So every hiding rule is scoped to `html.ebajra-motion`, a class only
       JavaScript can add and a 2500ms watchdog in layout/theme.liquid removes.
       CSS alone can then never hide anything. This test is what keeps a future
       "simplification" from dropping the selector prefix — a change that looks
       harmless in review and costs a day of sales. */
    const sheet = STYLESHEETS.find((s) => s.path === MOTION_CSS_PATH);
    test.skip(sheet === undefined, `${MOTION_CSS_PATH} is not present — no motion layer to check.`);

    const HIDES = /(?:^|[\s;{])(?:opacity\s*:\s*0(?![.\d])|visibility\s*:\s*hidden|display\s*:\s*none)/i;
    const gated: string[] = [];
    const ungated: string[] = [];

    for (const rule of sheet!.clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const selector = rule[1].trim();
      const body = rule[2];
      if (!selector || selector.startsWith('@')) continue;
      if (!/\[data-ebajra-reveal/.test(selector)) continue;
      if (!HIDES.test(body)) continue;

      const line = lineOf(sheet!.clean, rule.index ?? 0);
      const entry = `${sheet!.path}:${line}  ${selector.replace(/\s+/g, ' ')}`;
      if (/\.ebajra-motion(?![\w-])/.test(selector)) gated.push(entry);
      else ungated.push(entry);
    }

    /* Without this, deleting the reveal rules altogether would read as a pass. */
    expect(
      gated.length,
      `No gated hiding rule found in ${MOTION_CSS_PATH}, so this test proved nothing. Either ` +
        'the reveal mechanism changed shape (update the parser here) or the initial states ' +
        'were removed — in which case the entrance animations no longer have anything to ' +
        'animate from.',
    ).toBeGreaterThan(0);

    expect(
      ungated,
      'Rule(s) hiding [data-ebajra-reveal] content OUTSIDE a selector containing ' +
        '.ebajra-motion. That is a storefront that blanks itself whenever the motion script ' +
        'fails to run — a failure the merchant never sees, because on their machine it runs. ' +
        'Scope the rule to html.ebajra-motion, which only JavaScript can set and the watchdog ' +
        'in layout/theme.liquid removes.',
    ).toEqual([]);
  });

  test('makes no request to a non-Shopify host', async () => {
    /* ALL BACKEND FUNCTIONALITY MUST COME FROM SHOPIFY ITSELF. In a stylesheet
       that means no @import and no url() pointing off-platform — a webfont from
       someone else's CDN is a third party in the critical render path. */
    const offenders: string[] = [];

    for (const sheet of STYLESHEETS) {
      for (const match of sheet.clean.matchAll(/\bhttps?:\/\/([a-z0-9.-]+)/gi)) {
        const host = match[1].toLowerCase();
        const allowed = ['shopify.com', 'shopifycdn.com', 'myshopify.com'].some(
          (h) => host === h || host.endsWith(`.${h}`),
        );
        if (!allowed) offenders.push(`${sheet.path}:${lineOf(sheet.clean, match.index ?? 0)}  ${match[0]}`);
      }
      for (const match of sheet.clean.matchAll(/@import\b/g)) {
        offenders.push(`${sheet.path}:${lineOf(sheet.clean, match.index ?? 0)}  @import`);
      }
    }

    expect(
      offenders,
      'Off-platform reference in a stylesheet. Shopify is the only backend: assets are ' +
        "served from the theme (asset_url) or Shopify's CDN. See scripts/follow-audit.mjs SHOPIFY-001.",
    ).toEqual([]);
  });
});

/**
 * A reference to one of `tokens` that is NOT already inside rgb()/rgba().
 *
 * Longest name first so --ebajra-accent does not swallow --ebajra-accent-secondary,
 * and a bounded lookbehind for the wrapper.
 */
function unwrappedTokenPattern(tokens: Set<string>, flags: string): RegExp {
  const alternation = [...tokens]
    .map((name) => name.replace(/^--/, ''))
    .sort((a, b) => b.length - a.length)
    .join('|');
  return new RegExp(String.raw`(?<!rgba?\(\s{0,8})var\(\s*--(?:${alternation})(?![\w-])`, flags);
}

/* ══════════════════════════════════════════════════════════════════════
   CLASS API
   ══════════════════════════════════════════════════════════════════════ */

describeStatic('class API — assets/ebajra-*.css', () => {
  test.beforeEach(() => {
    test.skip(
      primitivesSource === null,
      `${PRIMITIVES_PATH} is missing — see the failing "the primitives stylesheet exists" ` +
        'test in the "the design system is present on disk" suite.',
    );
  });

  /** Class names appearing in selector position (i.e. things we style). */
  function selectorClasses(): { name: string; file: string; line: number }[] {
    const found: { name: string; file: string; line: number }[] = [];

    for (const sheet of STYLESHEETS) {
      /* Capture the selector text preceding each `{`. For `@media … { .x { } }`
         the outer match starts with `@` and is skipped; the inner one is `.x`. */
      for (const rule of sheet.clean.matchAll(/([^{}]+)\{/g)) {
        const selector = rule[1].trim();
        if (!selector || selector.startsWith('@')) continue;

        /* Line of the class itself, not of the rule: a selector list spans
           several lines and reporting the first one sends the reader to a
           sibling selector. */
        for (const cls of selector.matchAll(/\.([A-Za-z0-9_-]+)/g)) {
          const index = (rule.index ?? 0) + rule[1].indexOf(selector) + (cls.index ?? 0);
          found.push({ name: cls[1], file: sheet.path, line: lineOf(sheet.clean, index) });
        }
      }
    }
    return found;
  }

  test('every styled class is ebajra-prefixed — we never fight Dawn', async () => {
    /* Dawn's .button is a three-layer construction: element background,
       ::before as the drop shadow, ::after as a FAKED border. Overriding it
       means fighting all three, forever, across upstream updates. Our
       primitives are standalone; this test keeps them that way. */
    const offenders = selectorClasses()
      .filter((c) => !c.name.startsWith('ebajra-') && !VENDOR_CLASS_PATTERN.test(c.name))
      .map((c) => `${c.file}:${c.line}  .${c.name}`);

    expect(
      [...new Set(offenders)],
      'Non-ebajra class in selector position. Our stylesheets must not style, extend or ' +
        "override Dawn's classes — .button in particular fakes its border with ::after, " +
        'so any override becomes a permanent three-layer argument with upstream. ' +
        'Build a standalone .ebajra-* class instead. (The one exception is vendor state ' +
        'classes the library itself writes; see VENDOR_CLASS_PATTERN.)',
    ).toEqual([]);
  });

  test('every class in the fixed API is implemented, and nothing outside it is invented', async () => {
    const classes = selectorClasses();

    const baseOf = (name: string) =>
      name
        .replace(/^ebajra-/, '')
        .split('__')[0]
        .split('--')[0];

    const ours = classes.filter((c) => c.name.startsWith('ebajra-'));
    const implementedBases = new Set(ours.map((c) => baseOf(c.name)));

    const missing = CLASS_API_BASES.filter((base) => !implementedBases.has(base));
    expect(
      missing.map((m) => `.ebajra-${m}`),
      'Class(es) promised by the API but not implemented. Anything consuming the design ' +
        'system expects these to exist; a missing class renders as unstyled markup, ' +
        'which looks like a bug in the consumer.',
    ).toEqual([]);

    /* The API is FIXED — an invented class is an undocumented dependency that
       the next person has no way to discover. */
    const invented = [
      ...new Set(
        ours
          .filter((c) => !EBAJRA_STATE_CLASSES.includes(c.name))
          .filter((c) => !CLASS_API_BASES.includes(baseOf(c.name)))
          .map((c) => `${c.file}:${c.line}  .${c.name}`),
      ),
    ];
    expect(
      invented,
      `Class(es) outside the fixed API. Allowed bases: ${CLASS_API_BASES.map((b) => `.ebajra-${b}`).join(', ')} ` +
        `(each may carry __parts and --modifiers), plus the state classes ${EBAJRA_STATE_CLASSES.join(', ')}. ` +
        'Extend the documented API deliberately rather than growing it by accident.',
    ).toEqual([]);
  });

  test('every documented modifier and part is implemented', async () => {
    const implemented = new Set(selectorClasses().map((c) => c.name));

    const missingModifiers = REQUIRED_MODIFIERS.filter((m) => !implemented.has(m));
    expect(
      missingModifiers.map((m) => `.${m}`),
      'Documented modifier(s) not implemented. A modifier that does nothing is worse than ' +
        'no modifier: the markup claims an intent the CSS never delivers, and nothing warns you.',
    ).toEqual([]);

    const missingParts = REQUIRED_PARTS.filter((p) => !implemented.has(p));
    expect(
      missingParts.map((p) => `.${p}`),
      'Documented part(s) not implemented.',
    ).toEqual([]);
  });
});

/* ══════════════════════════════════════════════════════════════════════
   BUILD ARTEFACTS
   ══════════════════════════════════════════════════════════════════════ */

describeStatic('build artefacts', () => {
  test('the vendored motion bundle is not stale', async () => {
    /* assets/vendor-motion-lenis.min.js is Motion One + Lenis, tree-shaken by
       scripts/build-vendor.mjs, and it is COMMITTED. It has to be: a Shopify
       theme has no build step at deploy time — `shopify theme push` uploads
       assets/ and does not run npm — so an uncommitted rebuild means the live
       storefront serves the previous bundle, or none.

       That makes staleness invisible in every other way: the source is right,
       the tests pass locally against a dev proxy that serves the same stale
       file, and the difference only shows up in production behaviour. Shell out
       to the builder's own --check, which rebuilds in memory and byte-compares. */
    const result = spawnSync(process.execPath, [VENDOR_BUILD_SCRIPT, '--check'], {
      cwd: repoRoot(),
      encoding: 'utf8',
      timeout: 45_000,
    });

    const output = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim();

    expect(
      result.status,
      `\`node ${VENDOR_BUILD_SCRIPT} --check\` exited ${result.status}.\n\n${output}\n\n` +
        `Run \`npm run build:vendor\` and commit ${VENDOR_BUNDLE_PATH}. If the failure is an ` +
        'esbuild import error instead, the builder cannot run at all — the committed bundle ' +
        'is then unverifiable, which is the same risk wearing a different hat.',
    ).toBe(0);
  });
});
