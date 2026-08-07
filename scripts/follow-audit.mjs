#!/usr/bin/env node
/**
 * follow:audit — the architecture-conformance gate.
 *
 * `lint:green` answers "is this code well-formed?".
 * This script answers "does this code follow the rules we committed to?".
 *
 * The rule that matters most here, and the reason this script exists:
 *
 *     ALL BACKEND FUNCTIONALITY MUST COME FROM SHOPIFY ITSELF.
 *
 * eBajra runs on Shopify. Liquid is rendered by Shopify's servers; carts,
 * checkout, customers, inventory, search, and payments are Shopify's
 * responsibility. There is no eBajra server, no eBajra database, and no
 * third-party API in the request path. That is not a preference — it is the
 * architecture, and a documented rule with no enforcement is a rule that
 * decays. So it is enforced here, mechanically, on every run.
 *
 * See CLAUDE.md and docs/backend-contract.md for the full contract.
 *
 * ── Two tiers of rules ────────────────────────────────────────────────
 *
 * TIER 1 (`scope: 'all'`) — architecture rules. Applied to EVERY file,
 *   including upstream Dawn. These describe the boundary of the system and
 *   nothing is allowed to cross it, no matter who wrote it.
 *
 * TIER 2 (`scope: 'ebajra'`) — craft rules: token discipline, a11y,
 *   responsive, i18n. Applied ONLY to eBajra-authored files (`ebajra-*` and
 *   anything listed in OWNED_FILES). Stock Dawn predates our design system;
 *   auditing it against our token scale would produce thousands of findings
 *   we have no intention of fixing, which would drown the findings we do care
 *   about. Scope is what keeps this report actionable.
 *
 * Usage:
 *   node scripts/follow-audit.mjs            # human-readable report
 *   node scripts/follow-audit.mjs --json     # machine-readable, for CI
 *   node scripts/follow-audit.mjs --tier=1   # architecture rules only
 *
 * Exit 0 = clean. Exit 1 = at least one `error` finding.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const argv = process.argv.slice(2);
const AS_JSON = argv.includes('--json');
const TIER_FILTER = argv.find((a) => a.startsWith('--tier='))?.split('=')[1] ?? null;

/* ══════════════════════════════════════════════════════════════════════
   CONFIGURATION
   ══════════════════════════════════════════════════════════════════════ */

/** Directories walked. Everything else (node_modules, .git, …) is ignored. */
const SCAN_DIRS = ['assets', 'sections', 'snippets', 'layout', 'templates', 'config', 'blocks'];

/**
 * Hosts that may legitimately appear in the source.
 *
 * Split by *why* they are allowed, because the two categories have very
 * different risk profiles and a future maintainer needs to know which is which.
 */
const ALLOWED_HOSTS = {
  /* First-party Shopify infrastructure. These ARE the backend. */
  shopify: [
    'shopify.com',
    'cdn.shopify.com',
    'shopifycdn.com',
    'fonts.shopifycdn.com',
    'myshopify.com',
    'shopifysvc.com',
    'shopifyapps.com',
    'shop.app',
    'shopifycloud.com',
  ],
  /*
   * XML/JSON-LD namespace identifiers. These are NOT network calls — no
   * request is ever made to them. `xmlns="http://www.w3.org/2000/svg"` is an
   * opaque identifier string that happens to be URL-shaped, and
   * `"@context": "https://schema.org"` is the same. Flagging them would be a
   * false positive, so they are allowed, but ONLY in namespace/context
   * position (enforced by NAMESPACE_CONTEXT below).
   */
  namespaces: ['www.w3.org', 'schema.org', 'www.schema.org'],

  /*
   * Third-party MEDIA EMBED providers.
   *
   * These are allowed, and the distinction matters. The rule this script
   * enforces is "no non-Shopify BACKEND" — nothing outside Shopify may be a
   * source of truth for commerce data. A YouTube or Vimeo <iframe> is not a
   * backend: it is merchant-authored CONTENT, chosen in the Theme Editor,
   * carrying no product, price, cart or customer data. Shopify's own Dawn
   * theme ships these embeds in sections/video.liquid and
   * sections/collage.liquid precisely because merchants need them.
   *
   * So the rule is scoped to what actually matters: these hosts are fine in
   * an iframe/embed position, and still an error if something tries to FETCH
   * from them (see EMBED_CONTEXT and the isRequestish check below).
   */
  mediaEmbeds: [
    'www.youtube.com',
    'youtube.com',
    'youtu.be',
    'www.youtube-nocookie.com',
    'player.vimeo.com',
    'vimeo.com',
  ],
};

/** A media-embed host is only acceptable in an embed/href position. */
const EMBED_CONTEXT = /(src|href|data-video-url|content)\s*=\s*["']?$/i;
/** …and never as the target of a data request. */
const DATA_FETCH = /fetch\s*\(|XMLHttpRequest|\.ajax\(|axios|import\s*\(/;

/** A URL to a namespace host is only OK when it appears in one of these roles. */
const NAMESPACE_CONTEXT = /(xmlns(:\w+)?|["']@context["']|\bprofile)\s*[=:]\s*$/;

/**
 * Dawn's real CSS breakpoints, MEASURED from the theme's own stylesheets
 * (not invented, and deliberately not a fashionable device-name scale):
 *
 *   min-width: 750px → 195 uses    max-width: 749px → 68 uses
 *   min-width: 990px →  61 uses    max-width: 989px → 31 uses
 *   1200px / 1400px  → a handful (page-width tiers)
 *
 * A layout that reflows at 812px while its neighbours reflow at 750px produces
 * an intermediate state nobody looks at and nobody tests. Reuse these.
 *
 * NOTE — two genuine off-by-one bugs exist in upstream Dawn and this rule
 * catches them: assets/base.css:3091 uses `min-width: 749px` (fires 1px early,
 * overlapping the mobile query) and assets/component-slider.css:20 uses
 * `min-width: 749px and max-width: 990px` (both bounds overlap their
 * neighbours). They are upstream, so Tier 2 scoping keeps them out of our
 * report — but they are documented in docs/ui-discipline.md.
 */
const CANONICAL_BREAKPOINTS = [750, 990, 1200, 1400];

/**
 * Spacing scale, in rem, INFERRED FROM MEASURED USAGE rather than imposed.
 *
 * Dawn sets `html { font-size: 62.5% }`, so 1rem = 10px. That makes the
 * familiar 8-point scale (0.8/1.6/2.4rem) actively wrong here — it would flag
 * the theme's four most common values. The real distribution is:
 *
 *   1rem (160)  1.5rem (139)  2rem (113)  0.5rem (78)  3rem (66)
 *   5rem  (57)  4rem   (54)   1.2rem (47) 2.5rem (35)  0.6rem (34)
 *   0.8rem (25) 0.2rem (24)   0.4rem (9)
 *
 * So the scale is a base-10 half-step system with a sub-1rem micro-tier.
 */
const SPACE_SCALE_REM = [
  0,
  0.2,
  0.4,
  0.5,
  0.6,
  0.8, // micro tier (icon gaps, borders, insets)
  1,
  1.2,
  1.5,
  2,
  2.5,
  3,
  3.5,
  4, // component tier
  5,
  6,
  7,
  8,
  9,
  10, // layout tier
];

/** Files we authored inside otherwise-upstream paths (Tier 2 applies to these). */
const OWNED_FILES = new Set([
  'layout/theme.liquid', // we inject the token layer here
]);

/** Minimum interactive target size, per WCAG 2.2 SC 2.5.8 (Target Size, Minimum). */
const MIN_TARGET_PX = 24;
/** Our own stricter bar, per WCAG 2.1 SC 2.5.5 (Enhanced) — what we design to. */
const PREFERRED_TARGET_PX = 44;

/* ══════════════════════════════════════════════════════════════════════
   FILE DISCOVERY
   ══════════════════════════════════════════════════════════════════════ */

/** @returns {string[]} repo-relative paths, POSIX separators. */
function walk(dir) {
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) return [];
  const out = [];
  for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) out.push(...walk(rel));
    else out.push(rel);
  }
  return out;
}

const ALL_FILES = SCAN_DIRS.flatMap(walk).filter((f) => /\.(liquid|js|css|json|mjs)$/.test(f));

/** eBajra-authored? Tier 2 rules apply only to these. */
const isOwned = (file) => path.basename(file).startsWith('ebajra-') || OWNED_FILES.has(file);

/* ══════════════════════════════════════════════════════════════════════
   FINDINGS
   ══════════════════════════════════════════════════════════════════════ */

const findings = [];

function report({ rule, severity, file, line, message, evidence, fix }) {
  findings.push({ rule, severity, file, line, message, evidence, fix });
}

/** Iterate a file's lines, skipping ones inside /* … *\/ or <!-- … --> comments. */
function eachLine(content, fn) {
  const lines = content.split(/\r?\n/);
  let inBlockComment = false;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    let text = raw;

    if (inBlockComment) {
      const end = text.indexOf('*/');
      if (end === -1) continue;
      text = text.slice(end + 2);
      inBlockComment = false;
    }
    const start = text.indexOf('/*');
    if (start !== -1 && !text.slice(0, start).includes('//')) {
      const end = text.indexOf('*/', start + 2);
      if (end === -1) {
        inBlockComment = true;
        text = text.slice(0, start);
      } else {
        text = text.slice(0, start) + text.slice(end + 2);
      }
    }
    /* Liquid comments and HTML comments, single-line forms. */
    if (/^\s*(\/\/|#|<!--)/.test(text.trim())) continue;

    fn(text, i + 1, raw);
  }
}

/* ══════════════════════════════════════════════════════════════════════
   TIER 1 — ARCHITECTURE RULES  (applied to every file)
   ══════════════════════════════════════════════════════════════════════ */

const URL_RE = /\bhttps?:\/\/([a-z0-9.-]+\.[a-z]{2,})(\/[^\s"'`)>]*)?/gi;

/** SHOPIFY-001 — no non-Shopify network host may appear in the source. */
function ruleNoForeignHosts(file, content) {
  eachLine(content, (text, lineNo) => {
    for (const m of text.matchAll(URL_RE)) {
      const host = m[1].toLowerCase();
      const bare = host.replace(/^www\./, '');

      const isShopify = ALLOWED_HOSTS.shopify.some((h) => host === h || host.endsWith(`.${h}`) || bare === h);
      if (isShopify) continue;

      const before = text.slice(0, m.index);

      const isNamespace = ALLOWED_HOSTS.namespaces.includes(host);
      if (isNamespace && (NAMESPACE_CONTEXT.test(before) || /xmlns|@context/.test(before))) {
        continue; // an identifier string, not a request
      }

      /* Media embeds are content, not backend — allowed in an embed position,
         still an error if anything tries to fetch data from them. */
      const isMediaEmbed = ALLOWED_HOSTS.mediaEmbeds.includes(host);
      if (isMediaEmbed && !DATA_FETCH.test(text)) {
        /* Embed position, OR a section-schema `default`/`placeholder` value —
           the sample video URL a merchant sees before choosing their own. */
        if (
          EMBED_CONTEXT.test(before) ||
          /<iframe|<a\s|video_url|embed/i.test(text) ||
          /"(default|placeholder|info)"\s*:/.test(text)
        ) {
          continue;
        }
      }

      report({
        rule: 'SHOPIFY-001',
        severity: 'error',
        file,
        line: lineNo,
        message: isMediaEmbed
          ? `Data fetched from media host "${host}". Embeds are content and are allowed; fetching DATA from a non-Shopify host is not.`
          : `Non-Shopify host "${host}" referenced. All backend functionality must come from Shopify itself.`,
        evidence: m[0].slice(0, 120),
        fix:
          'Remove the dependency. If you need data, get it from Liquid objects, the Cart AJAX API, ' +
          'the Section Rendering API, or a Shopify app that exposes it through metafields. ' +
          "Third-party JS libraries must be VENDORED into assets/ and served by Shopify's CDN, " +
          'never loaded from unpkg/jsdelivr/cdnjs. ' +
          'If this is genuinely required, it needs an ADR in docs/decisions/ before it can land.',
      });
    }
  });
}

/**
 * SHOPIFY-002 — cart/checkout URLs must come from Shopify's `routes` object.
 *
 * This is not pedantry. On a store with multiple markets or languages, URLs
 * are locale-prefixed: `/en-ca/cart/add.js`. A hardcoded `/cart/add.js` posts
 * to the wrong locale root, silently dropping the customer's market context —
 * the cart mutates under the primary market's currency and the customer sees a
 * price change at checkout. `routes.cart_add_url` always resolves correctly.
 */
const HARDCODED_ROUTE_RE =
  /["'`](\/(?:cart(?:\/(?:add|change|update|clear))?(?:\.js)?|checkout|search(?:\/suggest)?(?:\.js)?|account(?:\/\w+)?|products\/|collections\/)[^"'`]*)["'`]/g;

function ruleRoutesObject(file, content) {
  if (!/\.(js|liquid)$/.test(file)) return;

  eachLine(content, (text, lineNo) => {
    /* A line that already derives from routes.* is fine. */
    if (/routes\./.test(text)) return;
    /* Liquid `assign`-style comparisons and CSS selectors are not fetches. */
    if (/^\s*(\/\/|\*)/.test(text)) return;

    for (const m of text.matchAll(HARDCODED_ROUTE_RE)) {
      const url = m[1];
      /* Only flag when it is plausibly used as a request target. */
      const isRequestish = /fetch\s*\(|action\s*=|\.href|\.action|url\s*[:=]|post\(|XMLHttpRequest|navigate\(/.test(
        text,
      );
      if (!isRequestish) continue;

      report({
        rule: 'SHOPIFY-002',
        severity: 'error',
        file,
        line: lineNo,
        message: `Hardcoded Shopify path "${url}". Use the Liquid \`routes\` object so multi-market and multi-language stores resolve correctly.`,
        evidence: text.trim().slice(0, 140),
        fix:
          'Replace with the matching route: routes.cart_add_url, routes.cart_change_url, ' +
          'routes.cart_update_url, routes.cart_url, routes.search_url, routes.predictive_search_url, ' +
          'routes.account_url. Pass it into JS from Liquid rather than reconstructing it client-side.',
      });
    }
  });
}

/**
 * SHOPIFY-003 — Shopify is the source of truth for commerce state.
 *
 * Caching a cart, price, or customer record in localStorage means two systems
 * believe they own the same fact. They will disagree — after a checkout in
 * another tab, after an inventory change, after a discount expires — and the
 * customer sees a stale total. Read commerce state from Shopify on demand.
 */
const COMMERCE_STATE_RE =
  /(?:local|session)Storage\s*(?:\.setItem\s*\(\s*|\[\s*)["'`]([^"'`]*(?:cart|price|customer|checkout|inventory|variant|total|discount)[^"'`]*)["'`]/gi;

function ruleNoClientSideCommerceState(file, content) {
  if (!/\.(js|liquid)$/.test(file)) return;

  eachLine(content, (text, lineNo) => {
    for (const m of text.matchAll(COMMERCE_STATE_RE)) {
      report({
        rule: 'SHOPIFY-003',
        severity: 'error',
        file,
        line: lineNo,
        message: `Commerce state "${m[1]}" persisted to browser storage. Shopify is the single source of truth for cart, pricing, and customer data.`,
        evidence: text.trim().slice(0, 140),
        fix:
          'Fetch it from Shopify when you need it (routes.cart_url + ".js", or the Section Rendering API). ' +
          'Browser storage is acceptable ONLY for pure UI preference — e.g. "is the filter drawer open" — ' +
          'never for anything the customer will be charged for.',
      });
    }
  });
}

/* ══════════════════════════════════════════════════════════════════════
   TIER 2 — CRAFT RULES  (eBajra-authored files only)
   ══════════════════════════════════════════════════════════════════════ */

/**
 * TOKEN-001 — no literal colours in eBajra CSS.
 *
 * Every colour must resolve, transitively, to a Shopify theme setting. The
 * merchant changes their palette in the Theme Editor and the whole site must
 * follow. A literal `#1a1a1a` is a pixel the merchant can no longer control.
 */
const LITERAL_HEX_RE = /#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})\b/gi;
const LITERAL_RGB_RE = /\b(rgba?|hsla?)\(\s*(?![^)]*var\()[^)]*\)/gi;
const NAMED_COLORS =
  /(?<![\w-])(?:aqua|black|blue|fuchsia|gray|grey|green|lime|maroon|navy|olive|purple|red|silver|teal|white|yellow|orange|pink|brown)(?![\w-])/gi;

function ruleNoLiteralColors(file, content) {
  if (!/\.(css|liquid)$/.test(file)) return;

  eachLine(content, (text, lineNo) => {
    /* Inside a Liquid {% style %} block the colour may come from settings —
       those lines legitimately contain literals produced by Shopify. */
    if (/\{\{|\{%/.test(text)) return;
    /* Only look at declaration lines. */
    if (!/:/.test(text)) return;

    const isColorProp =
      /(^|[\s;{])(color|background|background-color|border(?:-\w+)?-color|border|outline(?:-color)?|fill|stroke|box-shadow|text-shadow|caret-color|accent-color|--[\w-]*colou?r[\w-]*)\s*:/i.test(
        text,
      );
    if (!isColorProp) return;

    const hits = [...text.matchAll(LITERAL_HEX_RE), ...text.matchAll(LITERAL_RGB_RE), ...text.matchAll(NAMED_COLORS)];
    for (const m of hits) {
      report({
        rule: 'TOKEN-001',
        severity: 'error',
        file,
        line: lineNo,
        message: `Literal colour "${m[0]}" in eBajra CSS. Colour must resolve to a Shopify theme setting so the merchant controls it.`,
        evidence: text.trim().slice(0, 140),
        fix:
          'Use a token: rgba(var(--color-foreground), <alpha>), rgb(var(--color-background)), ' +
          'or an eBajra semantic token such as var(--ebajra-surface-raised). ' +
          'Add a new token to snippets/ebajra-tokens.liquid if none fits — do not inline the value.',
      });
    }
  });
}

/** TOKEN-002 — spacing must come from the scale. */
const SPACING_DECL_RE =
  /(?:^|[\s;{])((?:margin|padding|gap|row-gap|column-gap|inset|top|right|bottom|left)(?:-(?:block|inline)(?:-(?:start|end))?|-(?:top|right|bottom|left))?)\s*:\s*([^;{}]+)/gi;

function ruleSpacingScale(file, content) {
  if (!/\.css$/.test(file)) return;

  eachLine(content, (text, lineNo) => {
    for (const m of text.matchAll(SPACING_DECL_RE)) {
      const [, prop, value] = m;
      if (/var\(|calc\(|clamp\(|min\(|max\(|auto|inherit|initial|unset|%|env\(/.test(value)) continue;

      for (const num of value.matchAll(/(-?\d*\.?\d+)(rem|px)\b/g)) {
        const raw = parseFloat(num[1]);
        const rem = num[2] === 'px' ? raw / 10 : raw; // Dawn sets html{font-size:62.5%} → 1rem = 10px
        if (SPACE_SCALE_REM.includes(Math.abs(rem))) continue;

        report({
          rule: 'TOKEN-002',
          severity: 'warning',
          file,
          line: lineNo,
          message: `Off-scale spacing "${num[0]}" on \`${prop}\` (= ${Math.abs(rem)}rem). Not on the eBajra spacing scale.`,
          evidence: text.trim().slice(0, 140),
          fix: `Use a var(--ebajra-space-*) token. Scale (rem): ${SPACE_SCALE_REM.join(', ')}.`,
        });
      }
    }
  });
}

/** RESPONSIVE-001 — reuse Dawn's breakpoints; do not invent new ones. */
function ruleCanonicalBreakpoints(file, content) {
  if (!/\.(css|liquid)$/.test(file)) return;

  eachLine(content, (text, lineNo) => {
    if (!/@media/.test(text)) return;
    for (const m of text.matchAll(/(\d+(?:\.\d+)?)px/g)) {
      const px = parseFloat(m[1]);
      /* Dawn writes max-width queries as `(breakpoint - 1)px`, e.g. 749px. */
      if (CANONICAL_BREAKPOINTS.includes(px) || CANONICAL_BREAKPOINTS.includes(px + 1)) continue;

      report({
        rule: 'RESPONSIVE-001',
        severity: 'warning',
        file,
        line: lineNo,
        message: `Non-canonical breakpoint ${px}px. A layout that reflows out of step with its neighbours creates an untested intermediate state.`,
        evidence: text.trim().slice(0, 140),
        fix: `Use one of: ${CANONICAL_BREAKPOINTS.map((b) => `${b}px`).join(', ')} (or ${CANONICAL_BREAKPOINTS.map((b) => `${b - 1}px`).join(', ')} for max-width).`,
      });
    }
  });
}

/** A11Y-001 — never remove a focus indicator without providing another. */
function ruleFocusVisible(file, content) {
  if (!/\.css$/.test(file)) return;

  const lines = content.split(/\r?\n/);
  lines.forEach((text, i) => {
    if (!/outline\s*:\s*(none|0)(\s|;|$)/.test(text)) return;

    /* Look at the surrounding declaration block for a replacement indicator. */
    const blockStart = (() => {
      for (let j = i; j >= 0 && i - j < 40; j--) if (lines[j].includes('{')) return j;
      return Math.max(0, i - 10);
    })();
    const blockEnd = (() => {
      for (let j = i; j < lines.length && j - i < 40; j++) if (lines[j].includes('}')) return j;
      return Math.min(lines.length - 1, i + 10);
    })();
    const block = lines.slice(blockStart, blockEnd + 1).join('\n');

    if (/box-shadow\s*:(?!\s*none)|outline-offset|border(?:-\w+)?\s*:(?!\s*none)|background(?:-color)?\s*:/.test(block))
      return;

    report({
      rule: 'A11Y-001',
      severity: 'error',
      file,
      line: i + 1,
      message:
        'Focus outline removed with no replacement indicator in the same block. Keyboard users lose their position on the page.',
      evidence: text.trim().slice(0, 140),
      fix:
        'Either keep the outline, or provide a visible alternative in the same rule ' +
        '(box-shadow ring, border, background change). Prefer scoping removal to :focus:not(:focus-visible) ' +
        'so it only affects mouse users.',
    });
  });
}

/** A11Y-002 — interactive primitives must declare an adequate target size. */
function ruleTargetSize(file, content) {
  if (!/\.css$/.test(file)) return;

  eachLine(content, (text, lineNo) => {
    const m = text.match(
      /(?:^|[\s;{])(min-height|min-width|min-block-size|min-inline-size|height|width)\s*:\s*(\d*\.?\d+)(rem|px)\b/,
    );
    if (!m) return;
    const px = m[3] === 'rem' ? parseFloat(m[2]) * 10 : parseFloat(m[2]);
    if (px >= MIN_TARGET_PX) return;
    if (px === 0) return;

    report({
      rule: 'A11Y-002',
      severity: 'warning',
      file,
      line: lineNo,
      message: `Declared size ${m[0].trim()} (~${px}px) is below the WCAG 2.2 minimum target size of ${MIN_TARGET_PX}px.`,
      evidence: text.trim().slice(0, 140),
      fix:
        `If this selector is interactive, give it at least ${PREFERRED_TARGET_PX}px of hit area — ` +
        'a small visual icon can still carry a large target via padding or an ::after overlay. ' +
        'If it is decorative, ignore this finding.',
    });
  });
}

/**
 * TOKEN-003 — a token that carries a colour must be emitted PER SCHEME.
 *
 * This rule exists because the mistake it catches is invisible. CSS custom
 * properties substitute their `var()` references at computed-value time ON THE
 * ELEMENT WHERE THE PROPERTY IS DECLARED; descendants inherit the already-
 * substituted result. So:
 *
 *     :root { --ebajra-border: 0.1rem solid rgba(var(--ebajra-text), .15); }
 *
 * bakes in the ROOT scheme's text colour, once, forever. A section wrapped in
 * `.color-scheme-3` still draws a light-scheme border on its dark background.
 * Nothing errors. Nothing warns. It just looks slightly wrong in a way that
 * gets attributed to the designer.
 *
 * The test is mechanical: if a token's value contains a var() naming a colour
 * token, that token is scheme-dependent and belongs inside the
 * `{% for scheme in settings.color_schemes %}` loop.
 *
 * Taint propagates — a token built from a tainted token is itself tainted —
 * so this iterates to a fixed point rather than checking one level.
 */
const SCHEME_COLOUR_TOKENS = [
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

function ruleSchemeScopedColour(file, content) {
  if (!file.endsWith('ebajra-tokens.liquid')) return;

  const loopStart = content.indexOf('{%- for scheme in settings.color_schemes -%}');
  const loopEnd = content.indexOf('{%- endfor -%}', loopStart === -1 ? 0 : loopStart);
  if (loopStart === -1 || loopEnd === -1) return;

  /* Collect every declaration with its position and line number. */
  const decls = [];
  const declRe = /^[ \t]*(--ebajra-[a-z0-9-]+)[ \t]*:[ \t]*([^;]*);/gim;
  for (const m of content.matchAll(declRe)) {
    decls.push({
      name: m[1],
      value: m[2],
      index: m.index,
      line: content.slice(0, m.index).split(/\r?\n/).length,
      inLoop: m.index > loopStart && m.index < loopEnd,
    });
  }

  /* Fixed-point taint: seed with the scheme colours, then absorb any token
     whose value references something already tainted. */
  const tainted = new Set(SCHEME_COLOUR_TOKENS);
  let grew = true;
  while (grew) {
    grew = false;
    for (const d of decls) {
      if (tainted.has(d.name)) continue;
      for (const t of tainted) {
        /* `(?![\w-])` not `\b`: a word boundary matches between "border" and
           the "-" of "--ebajra-border-w", so `\b` would treat every token as a
           prefix match for its own longer siblings and taint them all. */
        if (new RegExp(`var\\(\\s*${t}(?![\\w-])`).test(d.value)) {
          tainted.add(d.name);
          grew = true;
          break;
        }
      }
    }
  }

  for (const d of decls) {
    if (!tainted.has(d.name)) continue;
    if (SCHEME_COLOUR_TOKENS.includes(d.name)) continue; // the seeds themselves
    if (d.inLoop) continue; // correctly scoped

    report({
      rule: 'TOKEN-003',
      severity: 'error',
      file,
      line: d.line,
      message: `"${d.name}" resolves to a colour token but is declared outside the colour-scheme loop. Its var() references substitute against the ROOT scheme and freeze there, so it silently ignores every section set to another scheme.`,
      evidence: `${d.name}: ${d.value.trim().replace(/\s+/g, ' ').slice(0, 90)}`,
      fix:
        'Move the declaration inside {%- for scheme in settings.color_schemes -%} so each ' +
        '.color-<id> block re-substitutes it against its own scheme. Purely numeric tokens ' +
        '(widths, offsets, durations) stay on :root — only colour-carrying ones move.',
    });
  }
}

/** I18N-001 — customer-facing copy must be a translation key. */
function ruleTranslations(file, content) {
  if (!/\.liquid$/.test(file)) return;
  if (/^assets\//.test(file)) return;

  eachLine(content, (text, lineNo) => {
    /* Text sitting between tags, e.g. `<span>Add to cart</span>`. */
    for (const m of text.matchAll(/>([^<>{%}]{4,})</g)) {
      const copy = m[1].trim();
      if (!copy) continue;
      if (!/[A-Za-z]{2,}\s+[A-Za-z]{2,}/.test(copy)) continue; // need ≥2 words
      if (/^[\d\s.,:;/|©®™+-]+$/.test(copy)) continue;
      if (/\|\s*t\b|\{\{|\{%/.test(copy)) continue;

      report({
        rule: 'I18N-001',
        severity: 'warning',
        file,
        line: lineNo,
        message: `Hardcoded customer-facing string "${copy.slice(0, 60)}". Shopify serves this store's locales; copy must be translatable.`,
        evidence: text.trim().slice(0, 140),
        fix: "Move the string into locales/en.default.json and render it with {{ 'your.key' | t }}.",
      });
    }
  });
}

/* ══════════════════════════════════════════════════════════════════════
   RULE REGISTRY
   ══════════════════════════════════════════════════════════════════════ */

const RULES = [
  { id: 'SHOPIFY-001', tier: 1, scope: 'all', title: 'No non-Shopify backend host', fn: ruleNoForeignHosts },
  { id: 'SHOPIFY-002', tier: 1, scope: 'all', title: 'Use the Liquid routes object', fn: ruleRoutesObject },
  { id: 'SHOPIFY-003', tier: 1, scope: 'all', title: 'Shopify owns commerce state', fn: ruleNoClientSideCommerceState },
  { id: 'TOKEN-001', tier: 2, scope: 'ebajra', title: 'No literal colours', fn: ruleNoLiteralColors },
  { id: 'TOKEN-002', tier: 2, scope: 'ebajra', title: 'Spacing on-scale', fn: ruleSpacingScale },
  { id: 'TOKEN-003', tier: 2, scope: 'ebajra', title: 'Colour tokens scoped per scheme', fn: ruleSchemeScopedColour },
  { id: 'RESPONSIVE-001', tier: 2, scope: 'ebajra', title: 'Canonical breakpoints', fn: ruleCanonicalBreakpoints },
  { id: 'A11Y-001', tier: 2, scope: 'ebajra', title: 'Focus indicator preserved', fn: ruleFocusVisible },
  { id: 'A11Y-002', tier: 2, scope: 'ebajra', title: 'Adequate target size', fn: ruleTargetSize },
  { id: 'I18N-001', tier: 2, scope: 'ebajra', title: 'Translatable copy', fn: ruleTranslations },
];

/* ══════════════════════════════════════════════════════════════════════
   RUN
   ══════════════════════════════════════════════════════════════════════ */

const active = RULES.filter((r) => !TIER_FILTER || String(r.tier) === TIER_FILTER);

let scanned = 0;
for (const file of ALL_FILES) {
  let content;
  try {
    content = fs.readFileSync(path.join(ROOT, file), 'utf8');
  } catch {
    continue;
  }
  scanned++;
  const owned = isOwned(file);
  for (const rule of active) {
    if (rule.scope === 'ebajra' && !owned) continue;
    rule.fn(file, content);
  }
}

const errors = findings.filter((f) => f.severity === 'error');
const warnings = findings.filter((f) => f.severity === 'warning');

/* ── JSON output ──────────────────────────────────────────────────── */
if (AS_JSON) {
  process.stdout.write(
    JSON.stringify(
      {
        ok: errors.length === 0,
        scanned,
        rulesRun: active.map((r) => r.id),
        counts: { error: errors.length, warning: warnings.length },
        findings,
      },
      null,
      2,
    ) + '\n',
  );
  process.exit(errors.length === 0 ? 0 : 1);
}

/* ── Human output ─────────────────────────────────────────────────── */
const C = {
  reset: '\x1b[0m',
  dim: '\x1b[2m',
  bold: '\x1b[1m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  cyan: '\x1b[36m',
  mag: '\x1b[35m',
};

const w = (s) => process.stdout.write(s);

w(`${C.bold}follow:audit${C.reset} ${C.dim}— architecture conformance${C.reset}\n`);
w(`${C.dim}${'─'.repeat(72)}${C.reset}\n`);
w(
  `${C.dim}Scanned ${scanned} files · ${active.length} rules${TIER_FILTER ? ` (tier ${TIER_FILTER} only)` : ''}${C.reset}\n`,
);
w(`${C.dim}Governing rule: all backend functionality must come from Shopify itself.${C.reset}\n`);

if (findings.length === 0) {
  w(`\n${C.green}${C.bold}✔ CLEAN${C.reset} — no conformance findings.\n\n`);
  process.exit(0);
}

/* Group by rule so the report reads as "here is the problem", not "here is line 41". */
const byRule = new Map();
for (const f of findings) {
  if (!byRule.has(f.rule)) byRule.set(f.rule, []);
  byRule.get(f.rule).push(f);
}

const order = { error: 0, warning: 1 };
const sortedRules = [...byRule.entries()].sort((a, b) => {
  const sa = order[a[1][0].severity] ?? 2;
  const sb = order[b[1][0].severity] ?? 2;
  return sa - sb || b[1].length - a[1].length;
});

for (const [ruleId, group] of sortedRules) {
  const meta = RULES.find((r) => r.id === ruleId);
  const sev = group[0].severity;
  const color = sev === 'error' ? C.red : C.yellow;
  const glyph = sev === 'error' ? '✖' : '⚠';

  w(
    `\n${color}${C.bold}${glyph} ${ruleId}${C.reset} ${C.bold}${meta?.title ?? ''}${C.reset} ${C.dim}(tier ${meta?.tier} · ${group.length} finding${group.length === 1 ? '' : 's'})${C.reset}\n`,
  );

  const shown = group.slice(0, 12);
  for (const f of shown) {
    w(`  ${C.cyan}${f.file}:${f.line}${C.reset}\n`);
    w(`    ${f.message}\n`);
    if (f.evidence) w(`    ${C.dim}│ ${f.evidence}${C.reset}\n`);
  }
  if (group.length > shown.length) {
    w(`  ${C.dim}… and ${group.length - shown.length} more (use --json for the full list)${C.reset}\n`);
  }
  if (group[0].fix) w(`  ${C.mag}→ ${group[0].fix}${C.reset}\n`);
}

w(`\n${C.dim}${'─'.repeat(72)}${C.reset}\n`);

if (errors.length > 0) {
  w(
    `${C.red}${C.bold}✖ FAILED${C.reset} — ${errors.length} error${errors.length === 1 ? '' : 's'}, ${warnings.length} warning${warnings.length === 1 ? '' : 's'}.\n`,
  );
  w(`${C.dim}Errors block the build. See CLAUDE.md § Backend contract.${C.reset}\n\n`);
  process.exit(1);
}

w(
  `${C.yellow}${C.bold}⚠ PASSED WITH WARNINGS${C.reset} — 0 errors, ${warnings.length} warning${warnings.length === 1 ? '' : 's'}.\n\n`,
);
process.exit(0);
