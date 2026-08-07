# UI discipline

The rules of engagement for the eBajra UI layer.

This document exists to stop the design system from rotting. Design systems do
not fail loudly; they fail one reasonable-looking exception at a time, until the
tokens describe a theme nobody is actually using. Every rule below has a reason
attached, because a rule whose reason has been forgotten is the first one
somebody deletes.

**Companion documents**

| Document                        | Covers                                                        |
| ------------------------------- | ------------------------------------------------------------- |
| `docs/primitives.md`            | How to use each primitive: parameters, classes, a11y contract |
| `docs/backend-contract.md`      | The Shopify-only backend rule (Tier 1 of the audit)           |
| `docs/local-development.md`     | Getting the theme running against a store                     |
| `snippets/ebajra-tokens.liquid` | The tokens themselves, with inline rationale                  |
| `assets/ebajra-primitives.css`  | The component layer that consumes them                        |
| `assets/ebajra-motion.js/.css`  | The motion layer ([§11](#11-motion))                          |
| `scripts/follow-audit.mjs`      | The machine that enforces most of this                        |

**The governing rule sits above all of it:** all backend functionality comes
from Shopify itself. There is no eBajra server, no eBajra database, no
third-party API in the request path. This document is about the UI layer, but
the UI layer is not exempt: no primitive fetches from a non-Shopify host, no
primitive persists cart, price or customer state to browser storage, and no
primitive hardcodes a Shopify path that `routes` should supply.

---

## 0. The short version

If you read nothing else:

1. No literal values in components. Everything is a token.
2. Colour tokens are **triplets**. Always `rgb(var(--x))` or `rgba(var(--x), a)`.
3. If a token's value contains a `var()` naming a colour token, that token is
   declared **inside the `.color-<id>` scheme loop**, never on `:root`. This is
   transitive, and `TOKEN-003` fails the build on it. Everything else — pure
   numbers, lengths, durations — goes on `:root`.
4. Everything we author is prefixed `--ebajra-` / `.ebajra-`. No exceptions.
5. Spacing comes from the base-10 half-step scale. Breakpoints are 750px and
   990px, nothing else. Viewport units appear only inside the `clamp()` display
   sizes.
6. 44px targets, visible `:focus-visible` ring, text never below alpha `.62`,
   colour never the only signal, every icon-only control has a name,
   `prefers-reduced-motion` respected.
7. Gold `#BA8843` is a **metal**, not an ink: rules, borders, icons, fills,
   large display type. It fails AA for body text and the project has accepted
   that knowingly ([§4](#4-the-brand-palette)).
8. Content is never hidden by CSS alone. Entrance animation hides only under
   `html.ebajra-motion`, which JS adds and a watchdog removes.
9. Every customer-facing string is a translation key.
10. `npm run verify` before you push.

---

## 1. The core principle

> **A value that appears in a component is a value the merchant can no longer
> control.**

This is the sentence the whole system hangs on. eBajra is a Shopify theme. The
merchant owns the brand, and they change it from the Theme Editor — not by
filing a ticket with us. The moment you write `color: #1a1a1a` in a component,
you have taken one pixel of that store away from them, permanently, and nothing
in the Theme Editor will ever move it again. Multiply that by a year of
"just this one" and the Theme Editor becomes decorative.

So the resolution chain is fixed, and it always runs all the way down:

```
component CSS  →  --ebajra-* token  →  Dawn --color-* / --font-* / --*-radius  →  Shopify theme setting
```

A component may reference a token. A token may reference a theme setting. A
component may **not** skip to the end and reference a raw value.

### What each token group actually resolves to

Verified against `snippets/ebajra-tokens.liquid`:

| Token group                                                                                                                                           | Resolves to                                                                                                                             | Merchant control                                                   |
| ----------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `--ebajra-surface`, `-surface-contrast`, `-text`, `-accent`, `-on-accent`, `-accent-secondary`, `-on-accent-secondary`, `-link`, `-shadow`, `-status` | Dawn's `--color-*` set, per colour scheme                                                                                               | Theme Editor → Colors → each scheme                                |
| `--ebajra-border`, `-border-strong`, `-elevation-0…4`, `-focus-ring`                                                                                  | Composites built from the row above — so they live in the scheme loop too ([§3](#3-colour-tokens-are-emitted-per-scheme-never-on-root)) | Indirectly, through the scheme                                     |
| `--ebajra-brand-gold`, `-brand-green`, `-brand-cream`, `-rule-gold`                                                                                   | `settings.ebajra_brand_*`. Scheme-**independent** on purpose ([§4](#4-the-brand-palette))                                               | Theme Editor → eBajra brand → Brand palette                        |
| `--ebajra-font-body`, `-font-heading`, `-font-weight-*`                                                                                               | `--font-body-family`, `--font-heading-family`, `--font-*-weight`                                                                        | Theme Editor → Typography                                          |
| `--ebajra-radius-control/-input/-surface/-media/-badge/-popup`                                                                                        | `--buttons-radius`, `--inputs-radius`, `--text-boxes-radius`, `--media-radius`, `--badge-corner-radius`, `--popup-corner-radius`        | Theme Editor → each corner-radius setting                          |
| `--ebajra-page-max`                                                                                                                                   | `--page-width`                                                                                                                          | Theme Editor → Layout → Page width                                 |
| `--ebajra-duration-instant/-fast/-base/-slow`                                                                                                         | `--duration-short/-default/-long`                                                                                                       | Theme (Dawn's animation scale)                                     |
| `--ebajra-reveal-distance/-duration/-scale`                                                                                                           | `settings.ebajra_motion_intensity` (`subtle` / `standard` / `expressive`)                                                               | Theme Editor → eBajra brand → Motion                               |
| Space, type sizes, display scale, leading, tracking, measure, alpha, z-index, control geometry, icon sizes, border widths, focus-ring geometry        | **Measured from the theme's own usage**                                                                                                 | Not merchant-facing — these are craft decisions, and they are ours |

The last category is the one people get wrong in the other direction. Not
every value is a merchant setting; Shopify does not expose a "line height" or
"z-index" control and we should not invent one. Those values are still tokens,
because a token is also how a decision gets made **once** instead of forty
times. But their justification is measurement, not merchant control. Both
justifications are legitimate. "I liked this number" is not.

### The corollary

If you find yourself needing a value that no token provides, you have hit one
of exactly three situations:

1. **A token exists and you did not find it.** Most common. Search
   `snippets/ebajra-tokens.liquid` before anything else.
2. **The design is wrong.** Second most common. A 13px gap in a 10/15/20 system
   is usually a sign the composition is off, not that the scale is missing a
   step. Fix the composition.
3. **The system has a genuine gap.** Rare, real, and handled in
   [§13 Adding a token](#13-adding-a-token).

Reaching for a literal is never the fourth option.

---

## 2. Colour is a triplet, not a colour

Dawn does not store colours as colours. It stores them as raw comma-separated
RGB components. `layout/theme.liquid:111-149` loops over `settings.color_schemes`
and emits them literally like this, one block per scheme (`--color-background`
at line 117, `--color-foreground` at line 136):

```text
--color-foreground: 18,18,18;
--color-background: 255,255,255;
```

That is deliberate and good: it means any consumer can compose alpha at the
point of use, `rgba(var(--color-foreground), 0.75)`, without the theme having
to pre-generate a variant for every opacity anyone might want.

Our aliases preserve the convention exactly. **`--ebajra-text` is a triplet.**
So are `--ebajra-surface`, `--ebajra-accent`, `--ebajra-shadow`, and every other
colour token.

### Correct

```css
color: rgb(var(--ebajra-text));
color: rgba(var(--ebajra-text), var(--ebajra-alpha-default));
background-color: rgb(var(--ebajra-surface));
border-color: rgba(var(--ebajra-text), var(--ebajra-alpha-border));
box-shadow: 0 0 0 var(--ebajra-border-w-thick) rgba(var(--ebajra-accent), var(--ebajra-alpha-border-strong));
```

The alpha is a token too. `0.35` happens to be the current value of
`--ebajra-alpha-border-strong`, but a hand-written `0.35` does not move when the
ramp is retuned — and `TOKEN-001` will not catch it, because the value contains
a `var()` and the rule's negative lookahead skips it. The alpha ramp is exactly
the kind of decision that has to move everywhere at once or not at all.

### The failure mode, precisely

```css
color: var(--ebajra-text); /* WRONG */
```

Here is what happens, step by step, because the shape of this bug is what makes
it expensive:

1. The custom property substitutes at computed-value time. The declaration
   becomes `color: 18,18,18`.
2. `18,18,18` is not a valid `<color>`. The declaration is **invalid at computed
   value time**.
3. Per the CSS Variables spec, an invalid-at-computed-value-time declaration is
   not simply dropped back to the previous cascade winner — the property is set
   to its inherited value (for inherited properties like `color`) or its initial
   value (for non-inherited ones).
4. **No error is logged. Nothing is struck through in DevTools' Styles pane.**
   The rule looks like it applied.
5. The element renders with its parent's colour, which is frequently _almost_
   right. On a light scheme, inheriting `--color-foreground` from an ancestor
   looks identical to the intended colour.

The result is a bug that presents as a specificity problem, or as "this only
breaks inside the drawer", or as "it's fine on desktop". People lose an
afternoon to it. Check the Computed pane, not the Styles pane: computed `color`
will show the inherited value, not yours.

The same trap applies in reverse. Do **not** write a colour token that already
contains `rgb()`:

```liquid
--ebajra-text: rgb(var(--color-foreground)); /* WRONG — breaks every alpha use site */
```

Tokens in, triplets out. Wrapping happens at the point of use, every time.

### Related consequence: `--ebajra-status`

`--ebajra-status` resolves to the scheme's own foreground, not to a red or a
green. That is not laziness — Dawn has no per-scheme status colour setting, so a
hardcoded red would be a literal (violating §1) and would clash with whatever
palette the merchant chose. It also means **status is never carried by colour**
in this system, which is exactly where WCAG 1.4.1 (Use of Colour) wants us. See
[§9](#9-the-accessibility-floor).

---

## 3. Colour tokens are emitted per scheme, never on `:root`

This is the subtlest rule in the system and the one most likely to be
re-broken. Write it on a sticky note.

### The mechanism

A custom property's `var()` references are substituted **at computed-value time,
on the element where the property is declared.** Descendants inherit the
already-substituted _result_, not the expression.

That sentence is the whole rule. Everything below is a consequence of it.

### Why the obvious thing is a bug

```liquid
:root { --ebajra-text: var(--color-foreground); /* BUG */ }
```

This reads as "an alias — `--ebajra-text` means whatever `--color-foreground`
means, wherever it is used." That is not what it does.

`--ebajra-text` is declared on `:root`. At the moment it computes, `var(--color-foreground)`
is resolved **against `:root`'s value of `--color-foreground`** — the default
scheme's foreground. The result, say `18,18,18`, is now baked in. Every
descendant inherits `18,18,18`, a literal string. The alias is frozen.

Now consider a section using a different scheme, which is completely normal in
Dawn and appears throughout `sections/`:

```liquid
<div class='color-{{ section.settings.color_scheme }} gradient'>
```

Dawn's own `.color-<id>` block re-declares `--color-foreground` on that div, so
Dawn's components correctly re-resolve. But `--ebajra-text` was already computed
up at `:root` and inherits down as a frozen literal. Our components render the
default scheme's colours inside a section that is supposed to be, say, inverted.
On a dark scheme that means dark text on a dark background.

**Nothing errors. Nothing warns. The audit cannot catch it.** It shows up as
"the footer looks wrong", weeks later, reported by the merchant.

### The correct construction

Re-declare the alias inside every scheme block — exactly the way Dawn handles
its own `--color-*` set. `snippets/ebajra-tokens.liquid` does this with a loop
over `settings.color_schemes`:

```liquid
{%- for scheme in settings.color_schemes -%}
  {%- if forloop.first -%}:root,{%- endif -%}
  .color-{{ scheme.id }} { --ebajra-surface: var(--color-background); --ebajra-text: var(--color-foreground); /* ...
  every other colour token ... */ }
{%- endfor -%}
```

Two details worth noticing:

- `:root,` is emitted only on the first iteration, so `:root` shares the first
  scheme's declarations. That gives elements outside any `.color-*` wrapper a
  sane default rather than nothing at all.
- The selector list means each `.color-<id>` gets its own declaration, so the
  substitution happens on the scheme-carrying element. That is the fix.

### The rule, stated as a rule

The test is mechanical, it is transitive, and there is no exception list:

> **If a token's value contains a `var()` naming a colour token, that token goes
> in the scheme loop.** It does not matter whether the colour token is Dawn's
> (`--color-*`) or one of ours (`--ebajra-*`), and it does not matter how many
> hops away it is. A token built from a scheme-dependent token is itself
> scheme-dependent.

Everything else goes in the single `:root` block: space, type, radius, duration,
z-index, geometry, alpha _numbers_, border _widths_, focus-ring _offsets_. These
carry no colour, so emitting them once per scheme would duplicate them for zero
benefit and a larger stylesheet.

### The composites that look like exceptions and are not

There is a strong intuition that a composite like this is safe on `:root`:

```css
--ebajra-border: var(--ebajra-border-w) solid rgba(var(--ebajra-text), var(--ebajra-alpha-border));
```

The reasoning goes: nobody _paints_ with `--ebajra-border` at `:root`; it is only
consumed later, on the element that sets `border: var(--ebajra-border)`, so the
inner `var(--ebajra-text)` must resolve there. **That reasoning is wrong, and it
is the single most expensive mistake available in this file.**

Substitution is not deferred to the use site. Per CSS Custom Properties Level 1,
the computed value of a custom property is its specified value **with every
`var()` already substituted**, resolved on the element where the property is
declared. Declared on `:root`, `--ebajra-border` computes once against `:root`'s
`--ebajra-text` — which is the first scheme's, because the loop emits `:root,` on
`forloop.first` — and every descendant inherits the finished string. Under the
eBajra preset, whose scheme 1 foreground is `#1C3329`, that is literally
`0.1rem solid rgba(28, 51, 41, 0.15)`. The `var()` is gone. There is nothing left
to re-resolve.

The failure that produces: a section wrapped in a dark `.color-scheme-3` draws a
near-black border on a near-black surface, and `.ebajra-focusable:focus-visible`
paints its two-layer ring inverted — the inner layer frozen to the light scheme's
surface, the outer contrast layer frozen to the light scheme's text. A keyboard
focus indicator that vanishes on every dark section is a WCAG 2.4.7 failure, and
it would have been produced by following the documentation.

So `--ebajra-border`, `--ebajra-border-strong`, `--ebajra-elevation-1` through
`-4` and `--ebajra-focus-ring` are all emitted **inside** the loop in
`snippets/ebajra-tokens.liquid`. Only their numeric inputs —
`--ebajra-border-w`, `--ebajra-border-w-thick`, `--ebajra-focus-ring-w`,
`--ebajra-focus-ring-offset`, the alpha ramp — stay on `:root`. Referencing those
from inside the loop is correct: substitution reads the computed value on _that_
element, and that element inherits them unchanged.

### This one is now enforced

`TOKEN-003` (`scripts/follow-audit.mjs`) runs against `ebajra-tokens.liquid`,
seeds a tainted set with the ten scheme colour tokens, absorbs any token whose
value references something already tainted, and iterates **to a fixed point** —
so a composite three hops from a colour is caught the same as a direct one. Any
tainted token declared outside the loop is an `error`, and errors block the
build.

That means the rule is no longer only a convention. But note what the rule still
cannot see: it checks placement, not correctness. Writing a colour token that is
already wrapped in `rgb()`, or consuming a triplet without wrapping it, is still
invisible ([§14](#14-enforcement-followaudit)).

### How to check by hand

In DevTools, put a `.color-<id>` wrapper with a non-default scheme around your
component, select an element inside it, open the **Computed** pane, and expand
the custom properties.

- `--ebajra-text` must show _that scheme's_ triplet, not the default's.
- `--ebajra-border` and `--ebajra-focus-ring` must show that scheme's colours
  **already substituted into the string** — that is what a correct value looks
  like here. Seeing the first scheme's numbers instead is the frozen bug.

If either is wrong, the token needs to move into the loop.

---

## 4. The brand palette

Five colours, decided by the project owner, live in `config/settings_data.json`
as the **eBajra** preset. Dawn's preset is kept alongside it so the whole look
can be reverted in one click from the Theme Editor.

| Colour        | Hex       | Role                |
| ------------- | --------- | ------------------- |
| Gold          | `#BA8843` | the metal accent    |
| Deep green    | `#1C3329` | the dark surface    |
| Cream         | `#F5EEE8` | the warm neutral    |
| White / black | —         | the stated neutrals |

The reference is Rolex, not fashion e-commerce: **every corner radius is 0**,
whitespace is generous, and the page width is `1400`. Sharp corners are the
cheapest signal of confidence available, and they cost nothing to maintain
because they are already a merchant setting.

### The five colour schemes

Set from the Theme Editor per section, exactly like any Dawn theme. Our tokens
re-resolve inside each one ([§3](#3-colour-tokens-are-emitted-per-scheme-never-on-root)).

| Scheme | Background | Text  | Text ratio | Button | Button label | Label ratio |
| ------ | ---------- | ----- | ---------- | ------ | ------------ | ----------- |
| 1      | white      | green | `13.51:1`  | gold   | green        | `4.30:1`    |
| 2      | cream      | green | `11.75:1`  | green  | cream        | `11.75:1`   |
| 3      | green      | cream | `11.75:1`  | gold   | green        | `4.30:1`    |
| 4      | gold       | green | `4.30:1`   | green  | cream        | `11.75:1`   |
| 5      | black      | cream | `18.28:1`  | gold   | black        | `6.69:1`    |

Two things to read off that table before you use it.

**Gold is never the `text` value.** It arrives as a button fill, as scheme 4's
background, and as `--ebajra-brand-gold` for hairlines. That is the intended
shape of the palette.

**Every gold surface in the preset except scheme 5's button carries text at
`4.30:1`** — scheme 4's whole body copy, and the green label on the gold buttons
in schemes 1 and 3. That is below the 4.5:1 AA threshold for body text and above
the 3:1 threshold for large text. Scheme 5's black-on-gold button, at `6.69:1`,
is the only text-on-gold pairing in the preset that passes AA at any size.

### Measured contrast

Stated plainly, because the numbers are the whole point of writing this down:

| Pair                | Ratio     | Verdict                                              |
| ------------------- | --------- | ---------------------------------------------------- |
| gold on white       | `3.14:1`  | **Fails** WCAG AA for body text (needs 4.5:1)        |
| gold on dark green  | `4.30:1`  | **Fails** AA for body text; passes AA for large text |
| black on gold       | `6.68:1`  | Passes AA                                            |
| green on white      | `13.50:1` | Passes AAA                                           |
| green on cream      | `11.70:1` | Passes AAA                                           |
| cream on dark green | `11.70:1` | Passes AAA                                           |

Ratios are symmetric, so "gold on dark green" is also "dark green on gold" —
which is the pairing scheme 4 uses for its body copy.

Large text, for the AA threshold of 3:1, means 24px or 18.7px bold — which in
this theme's 10px-root units is `2.4rem`, or the bottom of the display scale.

### The gold decision

**The project owner was shown these numbers and chose to keep `#BA8843` as-is in
every role, including body text.** That is an accepted, deliberate risk, recorded
here with the ratios attached so nobody has to rediscover them, and so nobody
"fixes" it as a bug. It is not an oversight.

The guidance that follows from it, which is what you should build to unless you
are told otherwise:

- **Gold is a metal, not an ink.** Rules, borders, icons, fills, keylines, and
  large display type. `--ebajra-rule-gold` exists so the signature hairline is
  one token and identical everywhere.
- Body copy on a light or dark surface takes green or cream. Those pairs are AAA
  and cost nothing.
- **Black on gold (`6.69:1`) is the safe way to put text _on_ the metal.** Only
  scheme 5's button does that today; scheme 4 and the gold buttons in schemes 1
  and 3 use green, at `4.30:1`.
- Set anything on a gold surface at large-text size (`2.4rem` / `--ebajra-display-sm`
  or above) where you can, since `4.30:1` clears the 3:1 large-text threshold
  comfortably.
- Where gold does carry body-sized text, it is a known exposure, not a new
  decision to make on the spot.

Nothing in the audit computes contrast ([§14](#14-enforcement-followaudit)), so
these numbers are the only record. Keep them accurate: if the merchant changes
`ebajra_brand_gold` in the Theme Editor, this table describes the default, not
their store.

---

## 5. Typography

All sans, tight, and unornamented. Headings `archivo_n4`, body `assistant_n4`,
both set through Shopify's font picker so the merchant can still change them.

### Tracking is in `em`, not `rem`

```css
--ebajra-tracking-display: -0.02em;
--ebajra-tracking-tight: -0.01em;
--ebajra-tracking-normal: 0;
--ebajra-tracking-wide: 0.04em;
--ebajra-tracking-eyebrow: 0.18em;
```

Tracking is a **proportion of the letterform**, so it has to scale with the type.
Dawn's fixed `0.06rem` is one physical gap doing two different jobs badly: it is
imperceptible on a 62px display heading and gappy on 11px legal copy. In `em`,
one value is correct at every size it is applied to.

This is the one place where the usual "everything is a rem" instinct is wrong,
and it is worth understanding why rather than memorising it: `rem` is right for
anything that should stay a fixed size relative to the page, `em` is right for
anything that should stay a fixed size relative to the text it is part of.

### The split is the brand signature

The two ends of that scale are doing opposite things on purpose:

- **Display type sets tight** (`-0.02em` / `-0.01em`). Large letterforms already
  carry enough space between them; closing it up reads as built and deliberate
  rather than airy.
- **Small uppercase labels set very wide** (`0.18em`). This is the "eyebrow"
  treatment — SINCE 1905, OYSTER PERPETUAL. Uppercase at default tracking reads
  as shouting; uppercase at `0.18em` reads as engraved.

Use `--ebajra-tracking-eyebrow` only on short uppercase labels. On a sentence it
destroys word shape and slows reading measurably.

### The display scale is the only place viewport units are allowed

```css
--ebajra-display-sm: clamp(2.4rem, 1.9rem + 2.5vw, 3.4rem);
--ebajra-display-md: clamp(3rem, 2.1rem + 4.5vw, 4.8rem);
--ebajra-display-lg: clamp(3.8rem, 2.4rem + 7vw, 6.6rem);
--ebajra-display-xl: clamp(4.6rem, 2.6rem + 10vw, 9.2rem);
```

Each of these replaces a breakpoint pair, and it never lands on an awkward
intermediate value between them — the same argument as
[§10.2](#102-fluid-over-fixed), from the type side.

The `vw` term is what makes it fluid; the min and max are what stop it becoming
unreadable at either extreme. **Do not write a bare `vw` anywhere else.** A
viewport unit outside a `clamp()` has no floor and no ceiling: it is illegible at
320px, absurd at 2560px, and it does not respond to text zoom, which breaks WCAG
1.4.4. Nothing in the audit will catch it — `TOKEN-002` skips any value
containing `clamp()`, and it does not look at `font-size` at all.

The rem sizes (`--ebajra-text-size-2xs` … `-xl`, 11px to 18px) are for body and
UI text and are not fluid. Fluid body copy is a common mistake: it makes the
reading size depend on the window, which is the one number a reader may already
have set deliberately.

---

## 6. Everything we author is `--ebajra-` / `.ebajra-` prefixed

Dawn ships over 200 custom properties and a large class surface. We share a
global namespace with all of it. The prefix is not tidiness — it is the only
thing standing between us and a class of bug that has no error message.

### The three real traps

These are not hypotheticals. They are in the repo right now.

**1. `--font-size` and `--letter-spacing` hold unitless numbers.**

`assets/component-rating.css` uses these two names for _ratios_, not lengths,
and multiplies them back into a length itself:

```css
/* component-rating.css:11-12 */
--letter-spacing: 0.8;
--font-size: 1.7;

/* component-rating.css:28-29 */
letter-spacing: calc(var(--letter-spacing) * 1rem);
font-size: calc(var(--font-size) * 1rem);
```

They are also fed into a larger `calc()` at lines 24-25 that positions the star
fill. Declare either name at `:root` with a length — `--font-size: 1.5rem`,
which is the most natural thing in the world to write — and the calc becomes
`calc(1.5rem * 1rem)`. That is invalid, the declaration drops, and star ratings
silently render at the wrong size with the fill mask misaligned. Product pages
break; your diff touched a stylesheet with no ratings in it.

**2. `--corner-radius` is referenced but never defined.**

```css
/* component-complementary-products.css:110 */
border-radius: calc(var(--corner-radius) - var(--border-width) - var(--image-padding));
```

Verified: `--corner-radius` is referenced exactly once in the entire theme and
defined **zero** times. The `calc()` is therefore invalid at computed-value
time and the whole declaration is dropped today. That rule is dead code.

Define `--corner-radius` anywhere in the cascade above it and the dead rule
**silently activates**, changing the corner rendering of complementary-product
media on product pages. Nothing you changed was related. Nothing logged. This is
the worst shape of bug there is: an action at a distance with a plausible
alibi.

**3. The gift card label set.**

`assets/template-giftcard.css` consumes `--color-button-label`,
`--color-secondary-button-label`, `--color-soldout-badge` and
`--color-soldout-badge-label` (lines 101, 110, 118-128, 221-223, 288-293).
Same hazard, same silence, on a template most people never open.

### Why the answer is a prefix and not "check first"

You cannot audit your way out of this. The failing declarations are dropped
silently; there is no console warning, no strikethrough in DevTools, and no
lint rule that can know which of Dawn's 200 properties are load-bearing in a
`calc()` three files away. Checking works right up until the day somebody is in
a hurry.

`--ebajra-` costs seven characters and removes the entire class of problem.

**The rule:** every custom property and every class name we author starts with
`ebajra-`. Including the ones that feel obviously safe. Including the ones
scoped inside a single component. There is no exception list, because an
exception list is a thing people add to.

This also gives us a free property: `grep -r "ebajra-"` is a complete inventory
of everything we own. And `scripts/follow-audit.mjs` uses exactly that fact to
decide which files its craft rules apply to — see [§14](#14-enforcement-followaudit).

---

## 7. Spacing is a base-10 half-step scale

### The 62.5% fact

Dawn sets `html { font-size: 62.5% }`. Browser default is 16px, so the root font
size is 10px, so **1rem = 10px** throughout this theme.

That single line invalidates the muscle memory you brought with you. `1.6rem` is
not 25.6px, it is 16px. `0.8rem` is 8px, not 12.8px. Every rem in this codebase
is "value times ten, in pixels", and every rem you write will be read that way
by the next person.

### Why not 8-point

The familiar 8-point scale in a 10px-root system is `0.8 / 1.6 / 2.4 / 3.2rem`.
Here is the theme's actual measured spacing distribution, counted from Dawn's
own stylesheets:

| Value    | Pixels | Uses |
| -------- | ------ | ---- |
| `1rem`   | 10     | 160  |
| `1.5rem` | 15     | 139  |
| `2rem`   | 20     | 113  |
| `0.5rem` | 5      | 78   |
| `3rem`   | 30     | 66   |
| `5rem`   | 50     | 57   |
| `4rem`   | 40     | 54   |
| `1.2rem` | 12     | 47   |
| `2.5rem` | 25     | 35   |
| `0.6rem` | 6      | 34   |
| `0.8rem` | 8      | 25   |
| `0.2rem` | 2      | 24   |
| `0.4rem` | 4      | 9    |

An 8-point scale excludes `1rem`, `1.5rem`, `2rem` and `3rem` — the four most
common values in the theme, 478 uses between them. Adopting it would mean every
new component sits one or two pixels out of step with every existing component
it is placed next to, forever, and the audit would flag the theme's own idiom as
a violation.

So the scale was **inferred from what the codebase already speaks**, not
imposed on it:

| Token                | Value    | Pixels | Typical use                         |
| -------------------- | -------- | ------ | ----------------------------------- |
| `--ebajra-space-3xs` | `0.2rem` | 2      | hairline offsets, optical nudges    |
| `--ebajra-space-2xs` | `0.4rem` | 4      | icon-to-label gaps                  |
| `--ebajra-space-xs`  | `0.6rem` | 6      | tight inline gaps                   |
| `--ebajra-space-sm`  | `0.8rem` | 8      | compact padding                     |
| `--ebajra-space-md`  | `1rem`   | 10     | the workhorse                       |
| `--ebajra-space-lg`  | `1.5rem` | 15     | default gutter, stack gap           |
| `--ebajra-space-xl`  | `2rem`   | 20     | card padding                        |
| `--ebajra-space-2xl` | `3rem`   | 30     | control padding-x, block separation |
| `--ebajra-space-3xl` | `4rem`   | 40     | section rhythm                      |
| `--ebajra-space-4xl` | `5rem`   | 50     | tablet gutter                       |
| `--ebajra-space-5xl` | `7rem`   | 70     | desktop gutter, section breaks      |

The audit's allowed set is slightly wider than the token list, because it also
accepts scale values that exist in the theme without a named token
(`0.5 / 1.2 / 2.5 / 3.5 / 6 / 8 / 9 / 10rem`). Prefer the named token; the
extra values exist so the audit stays honest about the theme rather than
generating noise.

The point of matching the codebase: **new code matches old code by default,
instead of drifting one pixel at a time.**

---

## 8. Breakpoints: 750px and 990px

### The canonical set

Measured from Dawn's stylesheets, not chosen from a device chart:

| Breakpoint | `min-width` uses | `max-width` form | `max-width` uses |
| ---------- | ---------------- | ---------------- | ---------------- |
| **750px**  | 195              | `749px`          | 68               |
| **990px**  | 61               | `989px`          | 31               |
| 1200px     | a handful        | `1199px`         | —                |
| 1400px     | a handful        | `1399px`         | —                |

750px and 990px are the real layout breakpoints. 1200px and 1400px are
page-width tiers only — use them for container sizing, not for reflow.

**Do not invent a breakpoint.** A component that reflows at 812px while
everything beside it reflows at 750px creates a 62px-wide intermediate layout
that nobody designed, nobody looks at, and nobody tests. It will be broken and
it will stay broken, because the only way to see it is to happen to have your
window at that width.

Dawn writes max-width queries as `breakpoint - 1`, so the pairs are
750/749 and 990/989 with no gap and no overlap. Match that.

### Direction: mobile-first

Base styles describe the narrow layout. `min-width` queries add to it. Use
`max-width` only when you genuinely need to _remove_ something above a
threshold and inverting the logic would be worse.

`snippets/ebajra-tokens.liquid` follows this: `--ebajra-gutter` is
`--ebajra-space-lg` (15px) at the base, stepping to `--ebajra-space-4xl` (50px)
at 750px and `--ebajra-space-5xl` (70px) at 990px.

### Two genuine off-by-one bugs in upstream Dawn

Both are real, both are verified in this repo, and **we do not replicate
either.** They are listed here so that when you find them you know they are
known, and so nobody "matches the existing pattern" by copying one.

**`assets/base.css:3091`**

```css
@media screen and (min-width: 749px) {
  .grid--peek .grid__item {
    padding-left: var(--grid-mobile-horizontal-spacing);
  }
}
```

Should be `750px`. It fires one pixel early, so at exactly 749px this query and
the surrounding mobile styling are both active. A one-pixel-wide window where
mobile and desktop rules overlap.

**`assets/component-slider.css:20`**

```css
@media screen and (max-width: 749px) { … }                          /* line 14 — correct */
@media screen and (min-width: 749px) and (max-width: 990px) { … }   /* line 20 — both bounds wrong */
```

The second query's lower bound overlaps the first (both match at 749px) and its
upper bound overlaps whatever starts at 990px (both match at 990px). Slider
padding is ambiguous at two specific widths, resolved only by source order.

These live in upstream Dawn, so the audit's Tier 2 scoping keeps them out of our
report — we did not write them and we are not going to fork Dawn's stylesheets
over two pixels. But in eBajra-authored files, `749px` in a `min-width` query is
a bug, `990px` in a `max-width` query is a bug, and `RESPONSIVE-001` will not
catch either of them, because both numbers are technically on the canonical
list. **The audit checks the number; you check the direction.**

---

## 9. The accessibility floor

Non-negotiable. Not a phase, not a follow-up ticket, not something the a11y
audit will catch later. A component that does not meet these is not finished.

Two of these are also legal obligations in most of the markets a Shopify store
sells into. All of them are cheaper to build in than to retrofit.

### 9.1 Interactive targets are at least 44 x 44 px

`--ebajra-control-h` is `4.4rem` = 44px. That is WCAG 2.1 SC 2.5.5 (Target Size,
Enhanced) and also Apple's and Google's minimum recommendation. Every
interactive primitive inherits it, so an adequate hit area is the **default**
rather than something you remember to add.

`--ebajra-control-h-sm` (36px) is deliberately below that bar. It is reserved
for controls nested inside an already-large target — a stepper button inside a
quantity control, for instance — where the parent supplies the hit area. It is
not a "compact" option to reach for because something looks chunky.

The visual mark may be smaller than the target. A 16px icon with padding to 44px
is correct and preferred over a 44px icon. An `::after` overlay that extends the
hit area beyond the visual box is also fine, as long as overlays from adjacent
controls do not overlap each other.

Note the gap between the audit and the rule: `A11Y-002` warns below **24px**
(WCAG 2.2 SC 2.5.8, Minimum). Our bar is 44px. **Passing the audit is not the
same as meeting the standard.**

### 9.2 Focus is always visible, and never removed bare

- Use `:focus-visible`, not `:focus`, so mouse users do not get a ring on click
  while keyboard users still do.
- Apply `var(--ebajra-focus-ring)`, or add the `.ebajra-focusable` class.
- **Never write `outline: none` without providing a replacement indicator in the
  same rule.** `A11Y-001` treats this as an error and blocks the build.

The ring is two-layer by design: an inner ring in the surface colour and an
outer ring in the text colour, so the indicator stays visible against both light
and dark backgrounds. A single-colour ring disappears against one of them.

There is a reason this is one token and not a copy-paste. Dawn defines
`--focused-base-box-shadow` at `assets/base.css:13`, then references it exactly
twice (`base.css:736`, `base.css:743`) — while the same literal ring value is
hardcoded **28 times across 9 files**. Changing Dawn's focus style today means
editing 28 places and missing several. We define it once.

### 9.3 Text never goes below alpha `.62`

Composited against a white surface, black text at a given alpha yields:

| Alpha                             | Contrast | Verdict                  |
| --------------------------------- | -------- | ------------------------ |
| `1.00` (`--ebajra-alpha-strong`)  | 21.0:1   | Emphasis                 |
| `0.75` (`--ebajra-alpha-default`) | 9.7:1    | Body default             |
| `0.62` (`--ebajra-alpha-muted`)   | 6.0:1    | **The floor.** Passes AA |
| `0.50`                            | 4.0:1    | Fails AA for body text   |
| `0.38` (`--ebajra-alpha-subtle`)  | 2.5:1    | Non-text only            |

`--ebajra-alpha-subtle` is for rules, dividers, and disabled marks. Putting body
copy on it makes the text legally inaccessible, and on a dark scheme it degrades
further. "It's only a caption" and "it's only the placeholder" are the two
sentences that precede this mistake.

### 9.4 Colour is never the sole carrier of meaning

WCAG 1.4.1. Roughly 4% of users have a colour vision deficiency, and everyone
has a phone in direct sunlight sometimes.

Every status, state, error, and category must be legible with colour removed —
via text, an icon, a shape, an underline, a position, or a pattern. This is why
`--ebajra-status` resolves to the scheme's foreground rather than a red: the
system structurally _cannot_ let you signal an error with colour alone, because
the colour is not distinct in the first place. Errors carry an icon and a
sentence. Required fields carry a mark and a programmatic `required`. Sold-out
badges carry the word.

The grayscale test: screenshot the component, desaturate it, and check that
every distinction survives.

### 9.5 Every icon-only control has an accessible name

An `<button>` containing only an SVG announces as "button" and nothing else. Use
`.ebajra-icon-button` with its required `label`, or supply `aria-label`
yourself. Decorative SVGs inside a labelled control get `aria-hidden="true"` and
`focusable="false"` so the icon does not add noise or become a tab stop in older
engines.

The name must be a translation key ([§12](#12-internationalisation)), and it must
describe the _action_, not the glyph: "Close cart", not "X".

### 9.6 `prefers-reduced-motion` is respected globally

Reduced motion is not a preference about taste. For users with vestibular
disorders, large-area movement can cause genuine nausea.

The primitives stylesheet zeroes the duration tokens under the media query,
which disables transitions system-wide from a single place rather than
per-component:

```css
@media (prefers-reduced-motion: reduce) {
  :root {
    --ebajra-duration-fast: 0ms;
    --ebajra-duration-base: 0ms;
    --ebajra-duration-slow: 0ms;
  }
}
```

That handles anything driven by `--ebajra-transition`. It does **not** handle
looping `animation`, JS-driven scroll effects, autoplaying video, or parallax.
Those are on you: disable them inside the same query. A shimmering skeleton is a
looping animation, and `ebajra-primitives.css` stops it explicitly for exactly
that reason.

The scroll-reveal and smooth-scroll layer opts out in three independent places —
see [§11](#11-motion). The important one there is that it checks the media query
**live**, because the OS setting can change while the page is open.

### 9.7 Semantics before ARIA

Use the native element. `<button>` for actions, `<a href>` for navigation,
`<input>`/`<select>` for data, `<fieldset>`/`<legend>` for grouped controls,
real heading levels in order. Native elements arrive with keyboard behaviour,
focus management, form participation and platform conventions already correct;
a `<div role="button">` arrives with none of it and you will reimplement all of
it badly.

ARIA is for describing what HTML cannot express. It is not a substitute for
HTML that can.

---

## 10. Responsive rules

### 10.1 Mobile-first

Base styles are the narrow layout. Add with `min-width`. See
[§8](#8-breakpoints-750px-and-990px).

### 10.2 Fluid over fixed

Prefer `%`, `fr`, `ch`, `min()`, `max()`, `clamp()`, `auto-fit`/`auto-fill`
grids and flex wrapping over a fixed width plus a breakpoint. A layout that
adapts continuously has no untested intermediate states, which is the same
argument as §8 from the other direction.

One caveat: `TOKEN-002` skips any spacing value containing `var()`, `calc()`,
`clamp()`, `min()`, `max()` or `%`. Wrapping a number in `clamp()` therefore
hides it from the audit. Self-police the numbers inside — they still come from
the scale.

### 10.3 No horizontal overflow at any width

Non-negotiable, and the single most common responsive defect. The usual causes
and their fixes:

| Cause                                            | Fix                                                                     |
| ------------------------------------------------ | ----------------------------------------------------------------------- |
| Flex/grid child refusing to shrink below content | `min-width: 0` on the child                                             |
| Long URL or unbroken token                       | `overflow-wrap: anywhere`                                               |
| `minmax(30rem, 1fr)` in a 320px viewport         | `minmax(min(30rem, 100%), 1fr)`                                         |
| Wide table or code block                         | `overflow-x: auto` on a wrapper — the _element_ scrolls, never the page |
| Image without a cap                              | `max-width: 100%`                                                       |
| Negative margin escaping the gutter              | Keep it inside a `overflow: clip` container, or don't                   |

`.ebajra-grid` already uses the `min(…, 100%)` form. If you write your own grid,
so must you.

### 10.4 Content reflows, it does not shrink

When space runs out, change the _arrangement_: a row becomes a column, three
columns become one, a horizontal nav becomes a drawer. Do not scale type down,
do not shrink hit targets, do not squeeze padding to nothing. §9.1 does not have
a mobile exemption; the accessibility floor is a floor at every width.

### 10.5 Test at 320px

320 CSS px is the target because WCAG 2.1 SC 1.4.10 (Reflow) requires content to
work at 320px without two-dimensional scrolling — which is also what a 1280px
desktop looks like at 400% zoom. It is the narrowest device still in real use.

The pass conditions at 320px: no horizontal scrollbar, no clipped text, no
overlapping controls, every target still 44px, and every string still fits its
container in the longest locale you support. German and Finnish compound nouns
are roughly 30% longer than English and are where fixed-width buttons break.

Also check 320px at 200% text zoom (`font-size` only, not page zoom). Anything
sized in `px` that should have been `rem` fails here.

---

## 11. Motion

Two files and an inline bootstrap: `assets/ebajra-motion.js`,
`assets/ebajra-motion.css`, and the `<script>` block at
`layout/theme.liquid:69-78`. The usage reference — every attribute, with
copy-pasteable markup — is in `docs/primitives.md` § Motion. This section is the
_why_.

### Why not Framer Motion

Framer Motion is a **React** library. This is a server-rendered Liquid theme with
no React runtime anywhere in it. Adopting it would mean shipping React and
ReactDOM, hydrating markup Shopify has already rendered correctly, and paying
that on every page load — to animate things. On a luxury storefront, perceived
performance _is_ the product; a slower page to get nicer transitions is a losing
trade in both directions.

What we use instead:

| Library                   | For           | Why                                                                                                |
| ------------------------- | ------------- | -------------------------------------------------------------------------------------------------- |
| **Motion One** (`motion`) | reveals       | Same engine and same author as Framer Motion, framework-agnostic, on the native Web Animations API |
| **Lenis**                 | smooth scroll | Small, `rAF`-driven, and it can be torn down cleanly                                               |

Both are **vendored** into `assets/vendor-motion-lenis.min.js` by
`scripts/build-vendor.mjs` (esbuild, tree-shaken: 88.7 KB, roughly 31 KB
gzipped — 43% smaller than shipping the two prebuilt bundles).

Two consequences worth knowing before you touch this:

1. **Never load either from a CDN.** An uncontrolled third-party script on a
   checkout path is exactly what the backend contract forbids, and
   `SHOPIFY-001` is an `error` — the build fails on the URL.
2. **The bundle is committed to git.** `shopify theme push` uploads `assets/`
   and does not run npm. A bundle that only exists after `npm run build:vendor`
   is a bundle that is absent in production. Run `npm run build:vendor:check` if
   you change a dependency.

### The safety mechanism, which is the important part

An entrance animation needs its target to start invisible. The obvious way to do
that is a stylesheet rule:

```css
[data-ebajra-reveal] {
  opacity: 0;
} /* NEVER DO THIS */
```

And now the page has a way to hide its own content forever. If the JS 404s, is
blocked by an extension, throws on an older engine, or simply never runs, the
markup is perfectly intact and the customer sees nothing. It fails silently, it
fails only for some visitors, and the merchant's own machine shows a working
site.

So the hidden state is gated on a class **only JavaScript can add**:

```css
html.ebajra-motion [data-ebajra-reveal] {
  opacity: 0;
}
```

and the inline bootstrap in `layout/theme.liquid` adds that class before first
paint, then starts a **2500 ms watchdog**. If `window.__ebajraMotionReady` has
not been set by then, the class is stripped and everything appears. The motion
script also removes it immediately if the vendor bundle is missing.

**CSS alone can never hide content in this theme.** Any new rule that hides
something for animation must be scoped under `html.ebajra-motion`. If you find
yourself writing a bare `opacity: 0` on content, you are re-introducing the bug
the watchdog exists to prevent.

### Reduced motion

`prefers-reduced-motion` is handled in three independent places, on purpose:

- The bootstrap **never adds the class at all** under the query, so those
  visitors do no work and have nothing to undo.
- `ebajra-motion.css` forces every reveal target to `opacity: 1`,
  `transform: none` with `!important` — which is justified here because it has to
  beat the inline styles the animation library writes onto elements.
- `ebajra-motion.js` never starts Lenis and never animates, and it **watches the
  media query live** rather than sampling it once at load. The OS setting can
  change while the page is open; a sampled check strands the user in whichever
  state they happened to load in.

This is on top of the global duration-zeroing in
[§9.6](#96-prefers-reduced-motion-is-respected-globally).

### The other four things the motion layer handles

Listed because each one is a bug you would otherwise ship:

- **Theme Editor re-renders.** Shopify fires `shopify:section:load` when a
  merchant edits a section and replaces its DOM wholesale. Without rebinding,
  every reveal target in that section stays at `opacity: 0` and the merchant
  watches their section vanish as they edit it.
- **Section Rendering API swaps.** Cart drawer, facets, pagination and quick-add
  inject server-rendered HTML at runtime and fire no `shopify:section:*` event
  on the storefront. A `MutationObserver` catches those.
- **RTL.** Horizontal reveals mirror under `html[dir='rtl']`. A "slide in from
  the left" that ignores direction reads backwards in Arabic and Hebrew, and
  this theme ships 30+ locales.
- **Anchors and focus.** Lenis owns the scroll position, so a native in-page jump
  would appear to do nothing. The click handler scrolls _and moves focus_ to the
  target — without the second half, a keyboard user activating a skip link
  watches the page move while their focus stays behind, which fails the people
  the link exists for.

Lenis is also **disabled on touch** (`pointer: coarse`). Native momentum
scrolling on a phone is hardware-accelerated, interruptible, and better than
anything `rAF` can do; overriding it makes mid-range devices feel worse and costs
battery.

### Merchant controls

Theme Editor → **eBajra brand** → Motion:

| Setting                   | Type                                   | State                                                                                  |
| ------------------------- | -------------------------------------- | -------------------------------------------------------------------------------------- |
| `ebajra_motion_intensity` | `subtle` \| `standard` \| `expressive` | **Live.** Drives `--ebajra-reveal-distance/-duration/-scale` in `ebajra-tokens.liquid` |
| `ebajra_smooth_scroll`    | checkbox                               | Declared in `config/settings_schema.json`, **not yet read** by the runtime             |
| `ebajra_scroll_reveal`    | checkbox                               | Declared in `config/settings_schema.json`, **not yet read** by the runtime             |

The last two are honest gaps, not documentation drift: the schema entries exist
and the merchant can toggle them, but nothing in `layout/theme.liquid` or
`ebajra-motion.js` consults them, so both behaviours are currently
unconditional. Wire them before telling a merchant they work — a control that
does nothing is worse than an absent one, because it moves the blame onto the
merchant.

Travel distance is small by design — `1.2rem` / `2.4rem` / `4.8rem` across the
three intensities. Long travel reads as a slideshow; short travel reads as the
page settling into place. Restraint is the difference between expensive and busy.

---

## 12. Internationalisation

### Every customer-facing string is a translation key

```liquid
{{ 'products.product.add_to_cart' | t }}
```

Not "eventually". Not "we'll extract them later". At the moment you write the
string.

### Why there is no later

Shopify serves this store's locales. The theme ships `locales/*.json` (this repo
has 30+), the merchant enables languages in the admin, and Shopify selects the
active locale from the market and URL and renders the `| t` filter against it,
server-side, on Shopify's infrastructure.

A hardcoded string is not _untranslated_. It is **untranslatable**. There is no
mechanism — not a filter, not an app, not a post-processing step — that reaches
into rendered markup and swaps literal text. The translation happens at render
time or it does not happen. A store selling into Quebec will serve your English
button to a French storefront, and the only fix is a code change.

This is the same principle as §1 wearing different clothes: a string baked into
a component is a string the merchant can no longer control.

### Where the strings live

- Customer-facing copy: `locales/en.default.json`
- Theme Editor labels and section schema: `locales/en.default.schema.json`,
  referenced as `"t:sections.foo.settings.bar.label"`

Existing top-level namespaces in `en.default.json`: `general`, `newsletter`,
`accessibility`, `blogs`, `onboarding`, `products`, `templates`, `sections`,
`localization`, `customer`, `gift_cards`, `recipient`. Put your key where it
belongs; do not start a parallel tree.

`accessibility.*` already holds the names for common icon-only controls —
`accessibility.close`, `accessibility.loading`, `accessibility.error`,
`accessibility.skip_to_text`. Reuse them.

**Resolve every key you write, including the ones in documentation.** A key that
does not exist renders as the literal string `Translation missing:
en.your.key` — on the storefront, to customers, with no error anywhere else. A
plausible-looking key in a copy-pasteable doc example is the same defect with a
delay fuse, because the next person pastes it into a section. Check it:

```bash
node -e "const t=require('./locales/en.default.json');console.log('blogs.article.read_more_title'.split('.').reduce((o,k)=>o&&o[k],t))"
```

Two traps in this repo specifically: `blogs.article` has `read_more_title`
(`"Read more: {{ title }}"`, which interpolates `title:`) and no `read_more`;
`customer.register` holds only `title`, `first_name`, `last_name`, `email`,
`password`, `submit`.

### Passing translated strings into primitives

Primitives take **already-translated** strings. They do not take keys and they
do not call `| t` internally — a primitive that translated its own arguments
would force every caller into one fixed key per parameter.

There is no precedent in this theme for applying a filter inside a `{% render %}`
argument, so do not rely on it. Translate first, then pass:

```liquid
{%- assign add_label = 'products.product.add_to_cart' | t -%}
{% render 'ebajra-button', label: add_label, variant: 'primary' %}
```

For interpolated strings, use `capture`:

```liquid
{%- capture reviews_label -%}
  {{ 'accessibility.star_reviews_info' | t: rating_value: rating, rating_max: 5 }}
{%- endcapture -%}
```

### What does not need a key

Numbers, dates, currency and product data come from Shopify already localised —
use the money filters (`money`, `money_with_currency`), not manual formatting.
Merchant-authored content (`product.description`, `page.content`, metafields) is
translated by the merchant through Shopify's own translation surface; render it
as-is.

Do not build a string out of translated fragments plus punctuation. Word order
differs between languages, and a sentence assembled from three keys is
untranslatable in a way that looks translated. One key, one complete sentence,
with named interpolation.

---

## 13. Adding a token

Tokens are cheap to add and expensive to remove. Once a token exists, it gets
used, and once it is used it cannot be deleted without touching every call site.
A token list that grows without resistance stops being a system and becomes a
dictionary of everything anyone has ever needed.

So there is a bar. It is not high, but it is real.

### When a new token is justified

- The value will be used in **three or more places**, or in one place that is
  clearly the first of a family.
- It expresses a **decision**, not a measurement of one specific layout. "Card
  padding" is a decision. "The exact width that makes this heading not wrap" is
  not.
- No existing token fits, and the nearest one is wrong rather than merely
  unfamiliar.
- It is derived: from a Shopify theme setting, from an existing token, or from a
  measurement of real theme usage. Not from taste.

### When it is not

- You need one value, in one component, once. Use the nearest scale value and
  adjust the composition.
- It is a _component_ knob, not a system value — `--ebajra-card-media-ratio`
  belongs next to the card, exposed as a tuning property with a token-derived
  fallback (see `docs/primitives.md`), not in `ebajra-tokens.liquid`.
- It is a one-off brand colour. That is a merchant setting or it does not exist.
- You are adding a step because the design used an off-scale value. Fix the
  design.

### The checklist before you commit one

1. **Name.** `--ebajra-` prefixed. Semantic (what it is _for_), not descriptive
   (what it looks like). `--ebajra-surface`, not `--ebajra-white`. Follows the
   existing `-3xs … -5xl` / `-sm -md -lg` conventions.
2. **Placement.** Does the value contain a `var()` naming a colour token —
   Dawn's or ours, at any depth? Then it goes **in the scheme loop**
   ([§3](#3-colour-tokens-are-emitted-per-scheme-never-on-root)), and
   `TOKEN-003` will fail the build if it does not. Everything else goes in the
   `:root` block, in the section it belongs to.
3. **Value.** A triplet if it is a colour. On-scale if it is a length. Derived
   from a setting where a setting exists.
4. **Comment.** Say where the value came from and why. Every existing token has
   this. It is the reason this system is still coherent — the reasoning is
   attached to the value, so the next person can tell whether their situation is
   the one it was designed for.
5. **Collision check.** `grep -rn -- "--your-name" assets/ snippets/ sections/ layout/`
   returns nothing outside your change. The prefix makes this a formality;
   run it anyway.
6. **Scheme check.** If it is a colour, verify in DevTools that it re-resolves
   inside a non-default `.color-<id>` wrapper.
7. **Documentation.** Add it to the relevant table in this document or in
   `docs/primitives.md`. An undocumented token will be re-invented under a
   different name within a month.

### Review bar

A token change is a change to a shared contract, so it gets read as one:
**a second reviewer, and an explicit note in the PR description saying what the
token is for and which three call sites justified it.** Adding a step to the
spacing scale or a new colour role additionally requires updating
`SPACE_SCALE_REM` or the scheme loop and re-running `npm run verify` — the audit
is part of the contract, not a separate concern.

Changing an _existing_ token's value is a bigger deal than adding one, because
every current consumer moves at once. That is the point of the system, and it is
also why it needs deliberate review rather than a drive-by.

---

## 14. Enforcement: `follow:audit`

A documented rule with no enforcement is a rule that decays. `npm run follow:audit`
mechanically checks most of this document on every run.

```bash
npm run follow:audit          # human-readable report
npm run follow:audit:json     # machine-readable, for CI
node scripts/follow-audit.mjs --tier=1   # architecture rules only
npm run verify                # lint:green + follow:audit — run this before you push
```

Exit 0 = clean or warnings only. **Exit 1 = at least one `error` finding, and
the build is blocked.**

### Two tiers

**Tier 1 — architecture (`scope: 'all'`).** Applied to every file, including
upstream Dawn. `SHOPIFY-001` (no non-Shopify host), `SHOPIFY-002` (use the
`routes` object, so multi-market and multi-language stores resolve correctly),
`SHOPIFY-003` (no commerce state in browser storage). These describe the
boundary of the system and nothing crosses it regardless of who wrote it. All
three are `error`. See `docs/backend-contract.md`.

`SHOPIFY-001`'s allow-list is split into three categories in
`scripts/follow-audit.mjs`, because they carry very different risk and a future
maintainer needs to know which is which:

| Category      | Examples                                               | Why it is allowed                                                                                                                                                      |
| ------------- | ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `shopify`     | `cdn.shopify.com`, `myshopify.com`, `shopifycloud.com` | This **is** the backend.                                                                                                                                               |
| `namespaces`  | `www.w3.org`, `schema.org`                             | Identifier strings, never requested. `xmlns="http://www.w3.org/2000/svg"` is opaque text that happens to be URL-shaped. Allowed only in namespace/`@context` position. |
| `mediaEmbeds` | `www.youtube.com`, `player.vimeo.com`, `youtu.be`      | Merchant-authored **content**, not a backend: no product, price, cart or customer data. Dawn ships these in `sections/video.liquid` and `sections/collage.liquid`.     |

The media-embed carve-out is scoped precisely, and the distinction is the whole
point of the rule: a YouTube `<iframe>` is fine, and **fetching data from
YouTube is still an error**. If the line also matches `DATA_FETCH`
(`fetch(`, `XMLHttpRequest`, `.ajax(`, `axios`, `import(`), the exemption does
not apply.

The audit currently reports **clean — 0 errors, 0 warnings.** If you find a doc
or a comment claiming otherwise, it is stale; run it.

**Tier 2 — craft (`scope: 'ebajra'`).** Token discipline, responsive, a11y,
i18n. Applied **only to eBajra-authored files**. Stock Dawn predates our design
system; auditing 200-odd upstream stylesheets against our scale would produce
thousands of findings we have no intention of fixing and would drown the ones we
care about. Scope is what keeps the report actionable.

### The Tier 2 rules, and exactly what each one catches

| Rule                                          | Severity  | Files                                | Catches                                                                                                                                                                                                                                                                                                                                                                                    | Does not catch                                                                                                                                                                                                                                                                                                                                     |
| --------------------------------------------- | --------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **TOKEN-001** No literal colours              | **error** | `.css`, `.liquid`                    | On a colour-ish property (`color`, `background`, `background-color`, `border[-side]-color`, `border`, `outline`, `fill`, `stroke`, `box-shadow`, `text-shadow`, `caret-color`, `accent-color`, or any `--*colour*` custom property): a hex literal (3/4/6/8 digits), an `rgb()/rgba()/hsl()/hsla()` that contains no `var()`, or one of 20 CSS named colours (`black`, `white`, `red`, …). | Any line containing `{{` or `{%` — inside a Liquid `{% style %}` block the colour legitimately comes from settings, so those lines are skipped wholesale. Also: colours reaching a property indirectly through a variable. **And a literal alpha**: `rgba(var(--x), 0.35)` contains a `var()`, so the negative lookahead skips the whole function. |
| **TOKEN-002** Spacing on-scale                | warning   | `.css` only                          | On `margin`, `padding`, `gap`, `row-gap`, `column-gap`, `inset`, `top/right/bottom/left` and their logical forms: any `rem` or `px` value not on the scale. `px` is divided by 10 first, because 1rem = 10px. Allowed (rem): `0, 0.2, 0.4, 0.5, 0.6, 0.8, 1, 1.2, 1.5, 2, 2.5, 3, 3.5, 4, 5, 6, 7, 8, 9, 10`.                                                                              | Values containing `var()`, `calc()`, `clamp()`, `min()`, `max()`, `env()`, `%`, `auto`, `inherit`, `initial`, `unset`. Non-`.css` files — spacing written inline in a `.liquid` `style` attribute is invisible to it.                                                                                                                              |
| **TOKEN-003** Colour tokens scoped per scheme | **error** | `snippets/ebajra-tokens.liquid` only | A `--ebajra-*` declaration whose value contains a `var()` naming a colour token, declared **outside** the `{%- for scheme in settings.color_schemes -%}` loop. Taint propagates to a fixed point, so a composite built from a composite built from a colour is caught too. See [§3](#3-colour-tokens-are-emitted-per-scheme-never-on-root).                                                | Any other file — a scheme-dependent value hardcoded into `ebajra-primitives.css` or a section is not this rule's business. The ten seed tokens themselves. Whether the loop is emitted in the right place relative to Dawn's.                                                                                                                      |
| **RESPONSIVE-001** Canonical breakpoints      | warning   | `.css`, `.liquid`                    | Any `<n>px` on a line containing `@media` where neither `n` nor `n+1` is in `[750, 990, 1200, 1400]`. So `750/749/990/989/1200/1199/1400/1399` all pass.                                                                                                                                                                                                                                   | **The direction of the query.** `min-width: 749px` and `max-width: 990px` both pass, and both are the exact upstream Dawn bugs from [§8](#8-breakpoints-750px-and-990px). Also container queries and JS-driven breakpoints.                                                                                                                        |
| **A11Y-001** Focus indicator preserved        | **error** | `.css` only                          | `outline: none` or `outline: 0` where the surrounding declaration block (scanned up to 40 lines either way) contains no replacement: no non-`none` `box-shadow`, no `outline-offset`, no non-`none` `border`, no `background`/`background-color`.                                                                                                                                          | A replacement that exists but is invisible — a `box-shadow` the same colour as the background satisfies the rule and fails the user. Also `:focus` used where `:focus-visible` was meant.                                                                                                                                                          |
| **A11Y-002** Adequate target size             | warning   | `.css` only                          | The first `min-height`/`min-width`/`min-block-size`/`min-inline-size`/`height`/`width` on a line, in `rem` or `px`, resolving below **24px** (`rem` x 10). `0` is exempt.                                                                                                                                                                                                                  | Our actual 44px bar — it only warns below 24px. Whether the selector is interactive at all (decorative sizes warn too; ignore those). Padding-derived hit area. More than one declaration per line.                                                                                                                                                |
| **I18N-001** Translatable copy                | warning   | `.liquid`, excluding `assets/`       | Text between `>` and `<` that is 4+ characters, contains at least two words of 2+ letters, is not purely numeric/punctuation, and does not already contain `\| t`, `{{` or `{%`.                                                                                                                                                                                                           | Strings in attributes (`alt`, `title`, `placeholder`, `aria-label`) — a huge blind spot. Single words ("Close"). Strings inside JS. Strings built by `capture`.                                                                                                                                                                                    |

### The scoping gotcha you will hit

Tier 2 applies to a file only if:

```js
path.basename(file).startsWith('ebajra-') || OWNED_FILES.has(file);
```

`OWNED_FILES` currently contains one entry: `layout/theme.liquid`.

So `snippets/ebajra-button.liquid` is audited. `snippets/product-card-v2.liquid`,
authored by us this afternoon, is **not** — it silently receives zero Tier 2
coverage and reports clean forever.

**If you author a file that is not named `ebajra-*`, add it to `OWNED_FILES` in
`scripts/follow-audit.mjs` in the same PR.** This is the single easiest way to
accidentally opt out of the entire craft ruleset.

Scanned directories are `assets`, `sections`, `snippets`, `layout`, `templates`,
`config`, `blocks`, for `.liquid`, `.js`, `.css`, `.json` and `.mjs`. Anything
outside those is not scanned at all.

### What the audit cannot see

Stated plainly, because a green report is not a proof of correctness and
treating it as one is how the rules decay anyway:

- **The frozen-token bug outside `ebajra-tokens.liquid`.** `TOKEN-003` now
  catches it in the token file, which is where it belongs. It does not look
  anywhere else, so the same mistake made in a section's `{% style %}` block is
  still invisible.
- **Triplet misuse.** `color: var(--ebajra-text)` contains no literal colour and
  no off-scale length. It passes every rule and renders wrong.
- **Literal alphas.** `rgba(var(--ebajra-text), 0.35)` satisfies `TOKEN-001` and
  drifts away from the alpha ramp the moment the ramp is retuned.
- **Prefix collisions.** Declaring `--font-size` at `:root` is invisible to the
  audit and breaks star ratings.
- **Contrast.** Nothing computes actual contrast ratios. §9.3 and
  [§4](#4-the-brand-palette) are on you.
- **Accessible names.** Nothing checks that an icon-only button has one.
- **Horizontal overflow.** Nothing renders the page. §10.3 and §10.5 are manual.
- **Attribute strings.** `I18N-001` reads element text, not `alt`, `title`,
  `placeholder` or `aria-label`.
- **Translation keys that do not resolve.** `I18N-001` checks that a string _is_
  a key, never that the key exists.
- **Viewport units.** Nothing objects to a bare `vw`; `TOKEN-002` skips anything
  containing `clamp()` and never looks at `font-size` at all
  ([§5](#5-typography)).
- **Anything about motion.** No rule knows that `html.ebajra-motion` exists, so
  nothing stops you writing a bare `opacity: 0` that orphans content
  ([§11](#11-motion)).

Run the audit, then look at the thing.

---

## 15. Before you open a PR

- [ ] `npm run verify` passes with zero errors, and you have read the warnings
      rather than scrolled past them.
- [ ] No literal colours, no off-scale lengths, no invented breakpoints, no
      literal alphas, no bare `vw`.
- [ ] Every colour use site is wrapped: `rgb(var(--x))` / `rgba(var(--x), a)`.
- [ ] Any new colour token is inside the scheme loop, and so is anything built
      from one.
- [ ] **Scheme check in DevTools.** Inside a non-default `.color-<id>` wrapper,
      open the Computed pane and confirm `--ebajra-text`, `--ebajra-border`,
      `--ebajra-border-strong`, `--ebajra-elevation-2` and `--ebajra-focus-ring`
      all carry _that_ scheme's colours. Tab to a control and look at the ring
      on a dark scheme — that is the one that fails silently.
- [ ] Every new custom property and class is `ebajra-` prefixed.
- [ ] New non-`ebajra-*` files are added to `OWNED_FILES`.
- [ ] Keyboard pass: every interactive element is reachable, in a sensible
      order, with a visible focus ring, and operable with Enter/Space.
- [ ] Targets are 44px. Icon-only controls have translated accessible names.
- [ ] Every customer-facing string, including attribute strings, is a `| t` key,
      and every key resolves in `locales/en.default.json`.
- [ ] Checked at 320px, 750px, 990px and wide. No horizontal scroll at any of
      them.
- [ ] Checked with `prefers-reduced-motion: reduce` active.
- [ ] Checked with **JavaScript disabled**: no content is missing. Nothing is
      hidden outside `html.ebajra-motion` ([§11](#11-motion)).
- [ ] Checked inside at least one non-default colour scheme.
- [ ] If you touched a vendored dependency, `npm run build:vendor` was re-run
      and `assets/vendor-motion-lenis.min.js` is in the commit.
