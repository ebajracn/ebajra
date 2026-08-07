# Primitives

The practical usage reference for the eBajra component layer.

Everything here is styled by `assets/ebajra-primitives.css` and draws with the
tokens in `snippets/ebajra-tokens.liquid`. If you have not read
`docs/ui-discipline.md`, read it first — this document assumes the rules and only
shows the usage.

**The class API is fixed.** These names, and no others. A new class name is a
change to a shared contract and goes through review; it is not something you add
because a modifier would be convenient today.

---

## Two kinds of primitive

The distinction is load-bearing and it is the first thing to get straight,
because half of this layer has no snippet at all.

**Snippet primitives** ship a Liquid file and are called with `{% render %}`.
There are six, and this is the complete list:

```
snippets/ebajra-button.liquid        snippets/ebajra-field.liquid
snippets/ebajra-icon-button.liquid   snippets/ebajra-card.liquid
snippets/ebajra-badge.liquid         snippets/ebajra-media.liquid
```

They exist because each one makes a wiring decision that must not be re-made at
a call site: a label-to-control `for`/`id` pair, an `aria-label` that cannot be
omitted, a stretched link that avoids nesting interactive content, a `srcset`
ladder.

**Class primitives** are a class name in `ebajra-primitives.css` and nothing
else. You apply the class directly to your own markup. There is no snippet to
render, and `{% render 'ebajra-stack' %}` fails Theme Check and renders
`Liquid error: Could not find asset snippets/ebajra-stack.liquid` as visible text
on the storefront.

They have no snippet because they have nothing to wire. `{% render %}` has no
slot or child-block mechanism, so a wrapper snippet would have to take its
children as a `capture`d string — which makes the markup harder to read, harder
to diff, and impossible to nest without a pile of temporary variables, in
exchange for nothing.

```liquid
{%- comment -%} Layout is a class, not a render {%- endcomment -%}
<div class='ebajra-stack' style='--ebajra-stack-gap: var(--ebajra-space-xl)'>…</div>
```

---

## Conventions

### How to read the accessibility contract

Each primitive lists two things, and the distinction between them is the whole
reason a design system is worth having:

- **Guaranteed** — the primitive does this for you, always, and you cannot
  accidentally lose it. Do not re-implement it and do not work around it.
- **Your responsibility** — the primitive structurally cannot know this. It
  will not warn you. If you skip it, the component ships broken for somebody.

A design system that blurs these two is worse than no system, because it
produces false confidence: people assume "I used the primitive" means
"it is accessible", stop checking, and ship nameless buttons at scale.

### Shared parameters

The snippet primitives share these three. Which ones a given snippet accepts is
listed per primitive, because they are **not** universal — `{% render %}` is an
isolated scope, so passing a parameter a snippet does not declare is a silent
no-op, not an error.

| Parameter | Type   | Accepted by                      | Notes                                                                                                                                                                                                                                    |
| --------- | ------ | -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `class`   | string | all six                          | Extra classes appended to the root. For **layout and positioning only** — margin, grid placement, order. Escaped.                                                                                                                        |
| `id`      | string | Button, IconButton, Badge, Field | Element id. On Field it is **required**, because the `for`/`aria-describedby` wiring is derived from it. Card and Media have no `id` parameter — wrap them if you need one.                                                              |
| `data`    | string | Button, IconButton, Badge        | Raw extra HTML attributes, inserted verbatim into the root tag: `data: 'data-cart-open aria-expanded="false"'`. **Injected unescaped — author-written literals only.** Never build it from customer, metafield or URL-parameter content. |

There is no `attributes` parameter anywhere. The escape hatch is called `data`,
and Field, Card and Media do not have it at all.

### Icons are asset names, not markup

`{% render %}` requires a quoted literal for the snippet name and rejects a
variable there, so a primitive cannot be handed "the name of an icon snippet to
render". It is handed the name of an **SVG asset** instead, and resolves it
through `inline_asset_content` — Dawn's own mechanism, which does accept a
variable:

```liquid
{% render 'ebajra-button', label: add_label, icon: 'icon-cart' %}
{% render 'ebajra-icon-button', icon: 'icon-close.svg', label: close_label %}
```

Both forms work; the snippet strips a trailing `.svg`, runs `handleize`, and
re-appends it. `handleize` is also the security boundary — it flattens slashes
and dots, so a caller cannot walk out of `assets/`, and only vector assets can
ever be inlined.

**Do not capture SVG markup and pass that.** It looks reasonable and it fails
silently: `handleize` turns the whole `<svg …>` blob into a slug like
`svg-xmlns-http-www-w3-org-2000-svg-fill-none-class-icon-cart…`, no such asset
exists, `inline_asset_content` returns nothing, and the button ships with no
icon and no error. On IconButton, where the icon is the only visible content, the
control renders as an empty 44px box.

### Strings are already translated, and filters do not survive the render tag

Primitives take **already-translated** strings and never call `| t` themselves. A
primitive that translated its own arguments would force every caller into one
fixed key per parameter.

More importantly, you cannot translate inline. A `{% render %}` argument is
parsed as `namedArgument := id ":" valueExpression`, and `valueExpression` is a
string, number, literal, variable lookup or range — **there is no filter
production**. A pipe in a render argument does not parse as part of the argument.

```liquid
{%- comment -%} BROKEN — the filters are not part of the argument {%- endcomment -%}
{% render 'ebajra-card', text: product.description | strip_html | truncatewords: 20 %}

{%- comment -%} Correct — hoist it {%- endcomment -%}
{%- assign card_text = product.description | strip_html | truncatewords: 20 -%}
{% render 'ebajra-card', text: card_text %}
```

The first form is worse than a syntax error: the card receives the full raw
`product.description` including its HTML tags, which `ebajra-card` then escapes
on output, so every card in the grid renders visible literal markup at full
length. Nothing logs.

The same applies to `| t`:

```liquid
{%- assign add_label = 'products.product.add_to_cart' | t -%}
{% render 'ebajra-button', label: add_label %}
```

> **Note.** Several snippet header comments in `snippets/` still show
> `label: 'some.key' | t` in their usage examples. Those examples are wrong for
> the reason above. The hoisted form is the correct one.

For interpolated strings, use `capture`:

```liquid
{%- capture reviews_label -%}
  {{ 'accessibility.star_reviews_info' | t: rating_value: rating, rating_max: 5 }}
{%- endcapture -%}
```

Liquid tags also cannot contain output tags, so `data: 'data-id="{{ product.id }}"'`
ships the literal text `{{ product.id }}`. Build it with `capture` first.

### Tuning properties

A tuning property is an `--ebajra-*` custom property the stylesheet reads and a
caller may override. They are deliberately few. The pattern in
`ebajra-primitives.css` is to declare the default **on the class itself**:

```css
.ebajra-stack {
  --ebajra-stack-gap: var(--ebajra-space-md);
}

.ebajra-stack > * + * {
  margin-block-start: var(--ebajra-stack-gap);
}
```

An inline `style` on the same element wins over the class rule, so setting it
works — and because it is a real declaration rather than a `var(x, fallback)`,
it also inherits, which is what makes a nested override behave predictably.

This is the complete list. **Nothing else is a knob.** If a property is not in
this table, the stylesheet does not read it and setting it does nothing at all —
which is the failure mode you will not notice, because there is no error.

| Property               | Declared on       | Default                                         |
| ---------------------- | ----------------- | ----------------------------------------------- |
| `--ebajra-stack-gap`   | `.ebajra-stack`   | `var(--ebajra-space-md)` (10px)                 |
| `--ebajra-cluster-gap` | `.ebajra-cluster` | `var(--ebajra-space-sm)` (8px)                  |
| `--ebajra-grid-gap`    | `.ebajra-grid`    | `var(--ebajra-space-xl)` (20px)                 |
| `--ebajra-grid-min`    | `.ebajra-grid`    | `calc(var(--ebajra-control-min-w) * 2)` = 24rem |
| `--ebajra-media-ratio` | `.ebajra-media`   | `1` — a **number**, width ÷ height              |

Everything else about a primitive is changed by picking a different modifier
class, a different token, or a different composition.

**The value you set must itself be a token.** Inline styles in Liquid are
invisible to `TOKEN-001` and `TOKEN-002` (see `docs/ui-discipline.md` §14), so
nothing will catch `--ebajra-stack-gap: 13px`. Discipline, not enforcement.

```liquid
<div class='ebajra-grid' style='--ebajra-grid-min: 30rem; --ebajra-grid-gap: var(--ebajra-space-2xl)'>
```

### Index

| Primitive                                     | Form                                | Kind          |
| --------------------------------------------- | ----------------------------------- | ------------- |
| [Button](#button)                             | `{% render 'ebajra-button' %}`      | Element       |
| [IconButton](#iconbutton)                     | `{% render 'ebajra-icon-button' %}` | Element       |
| [Field](#field)                               | `{% render 'ebajra-field' %}`       | Element       |
| [Select](#select)                             | Field with `type: 'select'`         | Element       |
| [Checkbox / Radio](#checkbox--radio)          | class only                          | Element       |
| [Card](#card)                                 | `{% render 'ebajra-card' %}`        | Composite     |
| [Badge](#badge)                               | `{% render 'ebajra-badge' %}`       | Element       |
| [Media](#media)                               | `{% render 'ebajra-media' %}`       | Element       |
| [Surface](#surface)                           | class only                          | Wrapper       |
| [Stack](#stack)                               | class only                          | Layout        |
| [Cluster](#cluster)                           | class only                          | Layout        |
| [Grid](#grid)                                 | class only                          | Layout        |
| [Container](#container)                       | class only                          | Layout        |
| [Skeleton](#skeleton)                         | class only                          | Element       |
| [Typography utilities](#typography-utilities) | class only                          | Display       |
| [Prose](#prose)                               | class only                          | Wrapper       |
| [VisuallyHidden](#visuallyhidden)             | class only                          | Utility       |
| [Focusable](#focusable)                       | class only                          | Utility class |
| [Motion](#motion)                             | data attributes                     | Behaviour     |

---

## Button

### Use it for

Anything the customer clicks that performs an **action**: add to cart, apply a
discount, submit a form, open a drawer, toggle a filter panel.

Also use it for **navigation styled as a button** — set `href` and the primitive
renders an `<a>` instead of a `<button>`, keeping the visual language while
using the correct element.

### Do not use it for

- **A link inside a sentence.** That is a plain `<a>`. A button-styled link mid
  paragraph destroys reading flow and lies about weight.
- **An icon-only control.** Use [IconButton](#iconbutton), which requires an
  accessible name.
- **Restyling Dawn's `.button`.** `.ebajra-button` is standalone. Dawn's
  `.button` is a three-layer construction — element background, `::before` for
  the drop shadow, `::after` for a **faked border** drawn with `box-shadow`
  (`assets/base.css:1245-1275`). Extending, overriding or mixing the two
  produces a doubled border and a shadow you cannot remove. Never put both
  classes on one element.

### Render call

```liquid
{%- assign add_label = 'products.product.add_to_cart' | t -%}
{%- capture form_id -%}product-form-{{ section.id }}{%- endcapture -%}

{% render 'ebajra-button',
  label: add_label,
  variant: 'primary',
  size: 'md',
  full: true,
  type: 'submit',
  name: 'add',
  form: form_id,
  icon: 'icon-cart',
  disabled: false,
  loading: false,
  id: 'add-to-cart',
  class: 'product-form__submit',
  data: 'data-testid="add-to-cart"'
%}
```

As a link:

```liquid
{%- assign view_label = 'products.product.view_full_details' | t -%}
{% render 'ebajra-button', label: view_label, href: product.url, variant: 'secondary', size: 'md' %}
```

### Parameters

| Parameter       | Type                                | Default   | Notes                                                                                                                                                                         |
| --------------- | ----------------------------------- | --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `label`         | string                              | —         | **Required.** Already translated. The visible text and, absent `aria_label`, the accessible name. Blank renders an HTML comment and no control.                               |
| `variant`       | `primary` \| `secondary` \| `ghost` | `primary` | Anything unrecognised falls back to `primary`.                                                                                                                                |
| `size`          | `sm` \| `md` \| `lg`                | `md`      | `md` = `--ebajra-control-h` (44px) and emits no modifier.                                                                                                                     |
| `full`          | boolean                             | `false`   | Fills its container's inline size.                                                                                                                                            |
| `href`          | string                              | —         | Present **and not disabled**: renders `<a>`. Otherwise `<button>`. Use `routes.*` for Shopify paths.                                                                          |
| `type`          | `button` \| `submit`                | `button`  | `<button>` only. Anything other than `submit` becomes `button`. The explicit default matters — a bare `<button>` inside a form defaults to `submit`. There is **no `reset`**. |
| `name`, `value` | string                              | —         | `<button>` only. For `{% form %}` submission.                                                                                                                                 |
| `form`          | string                              | —         | `<button>` only. Associates with a form by id when the button sits outside it.                                                                                                |
| `disabled`      | boolean                             | `false`   | With `href`, collapses the anchor to a disabled `<button>` — see below.                                                                                                       |
| `loading`       | boolean                             | `false`   | Adds `--loading`, `aria-busy="true"`, and a visually-hidden translated "Loading". Does **not** disable the control.                                                           |
| `icon`          | string (asset name)                 | —         | `'icon-cart'` or `'icon-cart.svg'`. Rendered **before** the label, inside `.ebajra-button__icon` with `aria-hidden="true"`.                                                   |
| `aria_label`    | string                              | —         | Overrides the accessible name. Must _contain_ the visible label verbatim (WCAG 2.5.3, Label in Name). When `loading` is also set, the translated "Loading" is appended to it. |

**Not parameters.** `icon_position`, `target`, `rel`, `aria_controls`,
`aria_expanded`, `aria_describedby`. Pass ARIA state and link relationships
through `data`:

```liquid
{% render 'ebajra-button', label: filters_label, data: 'aria-controls="facet-panel" aria-expanded="false"' %}
```

The icon is always leading. If you need a trailing icon, that is a class-form
button, not this primitive.

### Disabled links

HTML has no disabled state for an anchor, and the two ways to fake it are not
equivalent. Dropping `href` and adding `aria-disabled` leaves an element that is
not focusable and not in the tab order — the control **vanishes** for keyboard
and screen-reader users while still looking present on screen.

So `disabled: true` plus `href` emits a disabled `<button>` instead. Assistive
technology announces it as unavailable, it cannot navigate anywhere, and nobody
has to remember to also cancel the click. The cost is that a disabled link cannot
be styled as a link, which is fine — a disabled control should not look
actionable.

### Class API

| Class                       | Effect                                                                                                                        |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `.ebajra-button`            | Base. Real borders, `min-height: --ebajra-control-h`, `--ebajra-radius-control`, `min-width: --ebajra-control-min-w` (12rem). |
| `.ebajra-button--primary`   | `--ebajra-accent` fill, `--ebajra-on-accent` label.                                                                           |
| `.ebajra-button--secondary` | `--ebajra-accent-secondary` fill, `--ebajra-on-accent-secondary` label.                                                       |
| `.ebajra-button--ghost`     | Transparent fill and border.                                                                                                  |
| `.ebajra-button--sm`        | `--ebajra-control-h-sm` (36px), `--ebajra-control-pad-x-sm`, `min-width: 0`. See the note below.                              |
| `.ebajra-button--lg`        | `--ebajra-control-h-lg` (52px).                                                                                               |
| `.ebajra-button--full`      | `display: flex; width: 100%; min-width: 0`.                                                                                   |
| `.ebajra-button--loading`   | Label goes transparent (the box does not resize), a spinner is drawn by `::after`, pointer events are blocked.                |

The hover and press wash is a `::before` overlay tinted with `currentColor` at
`--ebajra-alpha-hover-wash` / `--ebajra-alpha-press-wash`. It is on the **base**
class, not on `--ghost`, so one pair of rules covers every variant and
automatically contrasts with whatever background the variant set.

**About `--sm` and the 44px bar.** The visible box is 36px, but `::after` extends
the pointer target back to 44px in the block axis, so the hit area still meets
`docs/ui-discipline.md` §9.1. Three things follow. The extender is scoped
`:not(.ebajra-button--loading)`, because `::after` is also the spinner and one
element has one of them. Adjacent small buttons stacked vertically will have
overlapping extenders. And the snippet's own guidance still stands — `sm` is for
a control nested inside an already-large target, not a "compact" option to reach
for because something looks chunky.

### Accessibility contract

**Guaranteed**

- Renders `<button>` or `<a href>` — never a `<div>`. Keyboard operation, focus
  order and form participation come from the platform.
- **It renders nothing at all rather than render a nameless control.** A blank
  `label` produces an HTML comment naming the file and the fix. An absent button
  is found on the first page load; a nameless one is found by an audit, years
  later, after it has been copy-pasted twenty times.
- At least 44px of hit area at every size, including `sm` via the `::after`
  extender.
- `type` is explicit on `<button>`, so a button in a form never submits by
  accident.
- Visible `:focus-visible` ring using `--ebajra-focus-ring`, plus a real
  `outline` fallback under `forced-colors: active`, where `box-shadow` is
  discarded.
- `disabled` sets the real `disabled` attribute, not just a class.
- `loading` sets `aria-busy="true"` **and** a visually-hidden translated
  "Loading", because `aria-busy` alone is announced inconsistently and motion
  alone is a purely visual signal. When `aria_label` is set, the busy text is
  folded into the name instead — an `aria-label` replaces an element's text
  contents when the accessible name is computed, so the hidden span would
  otherwise never be announced.
- The icon is `aria-hidden="true"`, so the label is not announced twice.
- Transitions run on `--ebajra-transition`, which is zeroed under
  `prefers-reduced-motion`.

**Your responsibility**

- **The label is real.** "Submit" and "Click here" are not labels. Say what
  happens.
- **`label` is translated.** The primitive does not translate, and it cannot —
  see the render-argument note in [Conventions](#conventions).
- Choosing action vs navigation. `href` is navigation; if clicking mutates the
  cart, it is a `<button>` inside a form or a JS handler, not a link.
- **Opening in a new window.** There is no `target` or `rel` parameter. Pass them
  through `data: 'target="_blank" rel="noopener"'`, and warn the user by
  appending `{{ 'accessibility.link_messages.new_window' | t }}` inside a
  [VisuallyHidden](#visuallyhidden).
- Disclosure semantics, entirely. The primitive emits no ARIA state; pass it
  through `data`, and keep `aria-expanded` in sync from your JS when the state
  changes.
- Announcing the _result_. `aria-busy` says "working"; it does not say "added to
  cart". Post-action feedback needs a live region you own.
- Not disabling as an error strategy. A `disabled` button is unfocusable and
  gives a screen-reader user no path to the reason. Prefer an enabled button
  that reports what is missing.

### Common mistake

Putting `.button` and `.ebajra-button` on the same element "to be safe". Dawn's
`::after` faked border renders _on top of_ our real border, at a different
radius, and no amount of `border: none` removes it because it is a `box-shadow`.
Pick one. In eBajra-authored markup, always ours.

---

## IconButton

### Use it for

A control whose entire visible content is an icon: close a drawer, open search,
increment quantity, toggle a wishlist, next/previous a slider.

### Do not use it for

- **Anything where a label would fit.** Icon-only controls are recognised more
  slowly and less accurately by everyone, not only assistive-technology users.
  Icon-only is a space decision; make it deliberately.
- **A decorative icon.** That is an inline SVG with `aria-hidden="true"`, not a
  control.
- **A control with visible text.** That is [Button](#button) with `icon`.

### Render call

```liquid
{%- assign close_label = 'accessibility.close' | t -%}

{% render 'ebajra-icon-button',
  icon: 'icon-close',
  label: close_label,
  size: 'md',
  round: true,
  type: 'button',
  disabled: false,
  id: 'cart-close',
  class: 'drawer__close',
  data: 'data-drawer-close aria-controls="cart-drawer" aria-expanded="false"'
%}
```

### Parameters

| Parameter               | Type                 | Default  | Notes                                                                                                                                                                                                                             |
| ----------------------- | -------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `icon`                  | string (asset name)  | —        | **Required.** `'icon-close'` or `'icon-close.svg'`. Blank renders an HTML comment and no control, because an empty box has no visible affordance.                                                                                 |
| `label`                 | string               | —        | **Required.** Already translated. Becomes `aria-label`. No fallback and no default: blank renders an HTML comment and no control, so the failure is loud in development rather than silent in production for screen-reader users. |
| `size`                  | `sm` \| `md` \| `lg` | `md`     | `md` emits no modifier.                                                                                                                                                                                                           |
| `round`                 | boolean              | `false`  | `--ebajra-radius-pill`.                                                                                                                                                                                                           |
| `href`                  | string               | —        | Present **and not disabled**: renders `<a>`. Same disabled-link rule as [Button](#disabled-links).                                                                                                                                |
| `type`                  | `button` \| `submit` | `button` | Anything other than `submit` becomes `button`. No `reset`.                                                                                                                                                                        |
| `name`, `value`, `form` | string               | —        | `<button>` only.                                                                                                                                                                                                                  |
| `disabled`              | boolean              | `false`  |                                                                                                                                                                                                                                   |
| `loading`               | boolean              | `false`  | Fades the icon, overlays a spinner, blocks pointer events, sets `aria-busy`, and appends the translated "Loading" to the accessible name.                                                                                         |

**Not parameters.** `pressed`, `expanded`, `controls`, `aria_label`.

`aria_label` is absent deliberately: two ways to set one name is one way too
many, they drift apart, and the wrong one wins silently. `label` **is** the
accessible name here.

ARIA state goes through `data`, which is exactly what the snippet's own usage
example shows:

```liquid
data: 'aria-controls="cart-drawer" aria-expanded="false"'
```

Emit `aria-pressed` only on a real toggle. `aria-pressed="false"` on a plain
button announces a toggle that does not exist.

### Class API

| Class                          | Effect                                                                                                                                                                                |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.ebajra-icon-button`          | Base. Square at `--ebajra-control-h`, glyph at `--ebajra-icon-lg` (20px), transparent fill.                                                                                           |
| `.ebajra-icon-button--sm`      | 36px box, glyph drops to `--ebajra-icon-md` (16px). `::after` extends the pointer target back to 44px in **both** axes — except while loading, when `::after` is the spinner instead. |
| `.ebajra-icon-button--lg`      | 52px box, glyph rises to `--ebajra-icon-xl` (24px).                                                                                                                                   |
| `.ebajra-icon-button--round`   | Pill radius.                                                                                                                                                                          |
| `.ebajra-icon-button--loading` | Icon at `opacity: 0`, `::after` spinner, `pointer-events: none`. Box size unchanged.                                                                                                  |

There are no `--primary` / `--secondary` / `--ghost` modifiers. IconButton is
visually neutral by design; it inherits its surroundings and gets its hover and
press states from the same `currentColor` wash as Button.

The glyph size is a **class**, not a knob. To make the glyph smaller without
shrinking the box, use `--sm`, which is the case that was designed for.

### Accessibility contract

**Guaranteed**

- Always has an accessible name, or does not render.
- The SVG sits inside a wrapper span carrying `aria-hidden="true"`, so the icon
  adds no noise and does not become a stray tab stop — and the attribute lands on
  the wrapper rather than on the SVG the caller supplied.
- 44px pointer target at every size, `--sm` included, regardless of glyph size.
- Real `<button>`/`<a>`, visible focus ring, real `disabled`.
- `loading` keeps the box exactly the same size and sets `pointer-events: none`,
  so the control cannot be double-submitted while it claims to be busy. A
  double-submitted add-to-cart is a duplicate line item.

**Your responsibility**

- The label names the **action**, not the glyph. "Close cart", not "X". "Search",
  not "Magnifier".
- The label is translated. Check `accessibility.*` in `locales/en.default.json`
  first — `close`, `loading`, `error` and others already exist.
- **All ARIA state**, through `data`, and keeping `aria-pressed` /
  `aria-expanded` in sync when JS changes it. The primitive emits neither.
- Naming the region referenced by `aria-controls`, and making sure that id
  exists.
- If the icon carries meaning nothing else carries (a coloured heart for
  "saved"), that fails WCAG 1.4.1 — add text or change the glyph, not just the
  colour.

### Common mistake

Shrinking the visible box to match a small icon by hand. A 24px icon button is a
24px target; on a phone it is a coin-flip whether the customer hits it. Use
`size: 'sm'`, which shrinks the glyph and the visible box while keeping the
pointer target at 44px, and reserve even that for controls nested inside an
already-large target.

---

## Field

### Use it for

Any single-line or multi-line **text-like** input with a label: email, name,
phone, discount code, search, quantity, address lines, a message body. It also
renders the `<select>` — see [Select](#select).

### Do not use it for

- **Checkboxes and radios.** Their label sits after the control, their indicator
  is the styled native input rather than a bordered box, and a radio group needs
  a `fieldset`/`legend` rather than a label. They are
  [class primitives](#checkbox--radio).
- **A label-less search box.** There is no such thing. The label is always
  rendered and there is no `label_hidden` parameter. If the design has no room
  for it, hide it yourself with `.ebajra-visually-hidden` on a wrapper — never
  with `display: none`, which removes it from the accessibility tree.
- **A layout for arbitrary controls.** Field owns one input. There is no
  `prefix` or `suffix` slot; a search field with a button beside it is a
  [Cluster](#cluster) holding a Field and a Button.

### Render call

Field renders **no form element**. Forms on this store are Shopify's — customer,
contact, newsletter and comment forms are all opened by a Liquid `{% form %}`
tag, which supplies the action, the method and the CSRF token. This snippet is
designed to sit inside one.

```liquid
{%- assign email_label = 'newsletter.label' | t -%}

{% form 'customer' %}
  {% render 'ebajra-field',
    id: 'newsletter-email',
    name: 'contact[email]',
    label: email_label,
    type: 'email',
    value: form.email,
    error: form.errors.messages.email,
    required: true,
    disabled: false,
    autocomplete: 'email',
    class: 'newsletter__field'
  %}
{% endform %}
```

Multi-line:

```liquid
{% render 'ebajra-field', id: 'contact-body', name: 'contact[body]', label: message_label, type: 'textarea', rows: 6 %}
```

### Parameters

This is the complete list. `{% render %}` is an isolated scope, so anything else
you pass is a silent no-op rather than an error.

| Parameter      | Type                                                                                       | Default | Notes                                                                                                                                                                                                                       |
| -------------- | ------------------------------------------------------------------------------------------ | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`           | string                                                                                     | —       | **Required.** Wires `<label for>`, `aria-describedby`, and the hint and error ids. Blank renders nothing at all.                                                                                                            |
| `name`         | string                                                                                     | —       | **Required.** The form field name Shopify receives.                                                                                                                                                                         |
| `label`        | string                                                                                     | —       | **Required.** Already translated. Always rendered.                                                                                                                                                                          |
| `type`         | `text` \| `email` \| `password` \| `tel` \| `number` \| `search` \| `textarea` \| `select` | `text`  | Allowlisted. Anything else — including `url` — falls back to `text`.                                                                                                                                                        |
| `value`        | string                                                                                     | —       | Pre-fill. Re-render it from `form.*` after a failed submit so the customer does not retype. On a `select`, this is the value marked `selected`.                                                                             |
| `placeholder`  | string                                                                                     | —       | An **example of the format**, never a substitute for the label. On a `select` it becomes the empty leading option.                                                                                                          |
| `hint`         | string                                                                                     | —       | Persistent help text, rendered **above** the control in the DOM as well as first in `aria-describedby`, so the constraint is read before the customer starts typing rather than after they have finished getting it wrong.  |
| `error`        | string                                                                                     | —       | Present: adds `--invalid` and `aria-invalid="true"`. Pass `form.errors.messages.<field>` straight from Shopify's `{% form %}`.                                                                                              |
| `required`     | boolean                                                                                    | `false` | Real `required` attribute plus a visible `*`.                                                                                                                                                                               |
| `disabled`     | boolean                                                                                    | `false` | Adds `--disabled` and the real attribute. A disabled control is skipped by keyboard navigation and its value is **not submitted**; if the value must still post, you want `readonly`, which this primitive does not expose. |
| `autocomplete` | string                                                                                     | —       | Use the real tokens: `email`, `tel`, `given-name`, `address-line1`, `postal-code`, `cc-number`. WCAG 1.3.5, and the difference between a checkout someone completes in one tap and one they type by hand.                   |
| `options`      | array                                                                                      | —       | `select` only. See [Select](#select).                                                                                                                                                                                       |
| `rows`         | number                                                                                     | `4`     | `textarea` only. Anything below 1 falls back to 4.                                                                                                                                                                          |
| `class`        | string                                                                                     | —       | Appended to the root wrapper.                                                                                                                                                                                               |

**Not parameters.** `label_hidden`, `prefix`, `suffix`, `inputmode`, `pattern`,
`min`, `max`, `step`, `minlength`, `maxlength`, `data`. There is no escape hatch
on this primitive: if you need one of those attributes on the input, that is a
change to `snippets/ebajra-field.liquid` and a review, not a workaround at the
call site.

### Class API

| Class                     | Part                                                                                                                                             |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `.ebajra-field`           | Root `<div>`. Flex column, `--ebajra-space-2xs` between parts.                                                                                   |
| `.ebajra-field__label`    | The `<label for>`. Contains an `aria-hidden` `*` when required.                                                                                  |
| `.ebajra-field__control`  | Flex row around the control, and the positioning context for anything overlaid. On a `select` it also carries `.ebajra-select`.                  |
| `.ebajra-field__input`    | The `<input>` / `<textarea>` / `<select>` itself. **This is what draws the box** — the border, the background and the `min-height` are all here. |
| `.ebajra-field__hint`     | Help text at `--ebajra-alpha-muted`, never lower.                                                                                                |
| `.ebajra-field__error`    | Error text at `--ebajra-status`, bold, prefixed by a visually-hidden translated "Error".                                                         |
| `.ebajra-field--invalid`  | Thickens the input border to `--ebajra-border-w-thick` and recolours it — a weight change, not only a tint.                                      |
| `.ebajra-field--disabled` | Dims the label and hint.                                                                                                                         |

`__control` does **not** draw the border. It is a positioning wrapper; the input
owns its own box. Styling `__control` as if it were the visible field produces a
doubled outline.

### Accessibility contract

**Guaranteed**

- A real `<label for="{id}">` is **always** rendered. Placeholder-as-label is not
  reachable through this primitive.
- `hint` gets `id="{id}-hint"`, `error` gets `id="{id}-error"`, and
  `aria-describedby` lists **both** when both exist, hint first — because
  assistive technology reads the referenced elements in list order, and "what
  this field wants" before "what went wrong with what you gave it" is the
  sequence that lets someone fix the input in one pass.
- Each id is appended only inside the condition that also renders its element, so
  there is never a dangling IDREF — browsers drop those silently. When there is
  neither hint nor error the attribute is omitted entirely, because
  `aria-describedby=""` is not the same as no attribute.
- `error` sets `aria-invalid="true"` alongside the visible message and the
  `--invalid` styling, so the state is carried by text and attribute, not by
  colour.
- **The error element carries `role="alert"`** — an assertive live region. That
  is deliberate: it announces when its content is inserted or changed, which is
  exactly right for an error written in by client-side validation after load.
- `required` emits the real `required` attribute, which maps to `aria-required`
  and is announced in the user's own language with no translation string from
  us. The visible `*` is a **shape**, not a colour, and it is `aria-hidden` so
  requiredness is not announced twice.
- Focus ring on `:focus-visible` of the input itself, plus an `outline` fallback
  under `forced-colors: active`.
- Hit area is `--ebajra-control-h`, and the `<label for>` is clickable, which
  extends the target.
- Hint text sits at `--ebajra-alpha-muted` (6:1) and there is no knob to dial it
  lower.
- Input text is `--ebajra-text-size-lg` = 16px exactly, because iOS Safari zooms
  the whole page when a focused input's text is below 16px and does not zoom back
  out.

**Your responsibility**

- `label`, `hint`, `error` and `placeholder` are all translated.
- Correct `autocomplete`. The primitive cannot infer that `name="contact[email]"`
  is an email.
- **The error message says how to fix it.** "Invalid" is not a message. "Enter
  an email address in the format name@example.com" is.
- **Not adding a second live region.** The error element is already
  `role="alert"`, so writing new text into it announces automatically. Wrapping
  the field in your own `aria-live="polite"` container makes both fire: the
  screen-reader user hears the same sentence twice, and the assertive one
  interrupts whatever was being read. Reuse `{{ id }}-error` and keep the element
  in the DOM across updates rather than replacing it.
- Knowing the one case `role="alert"` does not cover. Most screen readers do not
  announce a live region that already exists when the region is first parsed. A
  Shopify `{% form %}` error arrives on a server round trip, so it **is** present
  at load — which is precisely why the `aria-describedby` wire is not optional.
- Focus management after a failed submit: move focus to the first invalid field,
  or to an error summary.

### Common mistake

Leaving `label` blank and relying on `placeholder`. The field then renders
nothing at all, because `id`, `name` and `label` are required together — that is
the loud version. The quiet version is passing a throwaway label to satisfy the
guard: a placeholder is not an accessible name in every browser and
assistive-technology combination, it vanishes the moment the customer types, it
typically renders below 4.5:1 contrast, and it removes the only remaining
reference for what the half-filled box is.

---

## Select

**Select is not a separate snippet.** It is `ebajra-field` with
`type: 'select'`. There is no `snippets/ebajra-select.liquid`, and
`{% render 'ebajra-select' %}` will fail Theme Check and render
`Liquid error: Could not find asset snippets/ebajra-select.liquid` as visible
text on the storefront.

### Use it for

Choosing exactly one value from a **known, closed list** of roughly five or more
options: country, quantity above a threshold, sort order, a variant option with
many values.

### Do not use it for

- **Two or three visible options.** Use radios — one interaction instead of
  three, and all options readable at a glance.
- **Multi-select.** Use checkboxes. The native multi-select is close to unusable.
- **A menu of actions.** A `<select>` is for data. Navigation and actions belong
  in a real menu or a list of links.
- **Anything needing rich option markup.** Do not "upgrade" this to a
  div-listbox to get images into options. Rebuilding a select in ARIA means
  reimplementing typeahead, arrow keys, Home/End, page-up/down, the mobile wheel
  and form participation — and you will get one of them wrong.

### Render call

```liquid
{%- assign sort_label = 'products.facets.sort_by_label' | t -%}

{% render 'ebajra-field',
  id: 'sort-by',
  name: 'sort_by',
  label: sort_label,
  type: 'select',
  options: sort_options,
  value: collection.sort_by,
  placeholder: choose_label
%}
```

### The `options` shape

`options` is an array of either:

- **objects exposing `.value` and `.label`**, or
- **plain strings**, used as both the value and the visible text.

There is no key-name indirection — no `option_value_key`, no `option_label_key`
— and no `options_html` escape hatch. The snippet reads `option.value` and falls
through to the option itself when that is nil, then reads `option.label` and
falls through to the value. That is what makes both shapes work without the
caller normalising anything.

**`collection.sort_options` does not fit.** Its entries expose `.name`, not
`.label`, so every option would come out with the value as its visible text.
Remap first:

```liquid
{%- assign sort_options = '' | split: '' -%}
{%- for option in collection.sort_options -%}
  {%- capture entry -%}{{ option.value }}{%- endcapture -%}
  {%- comment -%} …build {value:, label:} pairs, or render the <select> by hand {%- endcomment -%}
{%- endfor -%}
```

If the remap is more awkward than the control is worth, write the `<select>`
yourself inside a `.ebajra-field__control.ebajra-select` wrapper. The class form
is fully supported; the chevron and the box come from CSS either way.

### Class API

There are no `__label` / `__control` / `__input` / `__chevron` parts and no
`.ebajra-select--invalid`. Select styling hangs off the Field parts:

| Selector                                       | Part                                                                                                                                              |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.ebajra-select`                               | Applied to `.ebajra-field__control` on a select. Positioning context, and the chevron's containing block.                                         |
| `.ebajra-select select`                        | The native `<select>`. Shares every rule with `.ebajra-field__input`, plus `appearance: none` and end padding that reserves room for the chevron. |
| `.ebajra-select::after`                        | The chevron. A `::after` pseudo-element, not an SVG.                                                                                              |
| `.ebajra-field--invalid .ebajra-select select` | The invalid treatment.                                                                                                                            |

The chevron is the right and bottom borders of a square rotated 45°, translated
`-70%` rather than `-50%` because the visible mass of a rotated square sits below
its geometric centre. It needs no asset, it inherits the text colour in every
scheme, and `pointer-events: none` keeps clicks reaching the control beneath it.

### Accessibility contract

**Guaranteed**

- A real `<select>`. Typeahead, arrow keys, Home/End, the mobile picker and form
  submission all come from the platform.
- Real `<label for>`, always rendered — same wiring as [Field](#field).
- The chevron is a pseudo-element, so it is not in the accessibility tree at all
  and cannot be announced. It also cannot swallow the click.
- End padding reserves room for the chevron, so a long option label cannot slide
  underneath it.
- 44px hit area; focus ring on `:focus-visible` of the `<select>`.
- `appearance: none` is paired with an explicit background and text colour, so
  the control stays legible in forced-colours and dark modes rather than
  inheriting a transparent-on-transparent default.
- **A required select gets an empty leading option** when you pass a
  `placeholder`, and that option is `disabled` only when the field is required —
  without it, the first real option is pre-selected and the constraint can never
  fail; with it always disabled, an optional select could never return to
  "nothing chosen".

**Your responsibility**

- Translating `label`, `hint`, `error`, `placeholder` and **every option label**.
  Options built from a Liquid loop over hardcoded strings are the most common
  `I18N-001` miss, and if you build them with `capture` the audit will not see
  them at all.
- Setting `value` from the real current state so a re-render does not reset the
  customer's choice.
- **Never auto-submitting on `change` without warning.** A keyboard user arrowing
  through options fires `change` on every option, navigating away mid-selection.
  Either submit on an explicit button, or announce the behaviour with
  `{{ 'accessibility.refresh_page' | t }}` inside a
  [VisuallyHidden](#visuallyhidden) — which is exactly why that string exists in
  `locales/en.default.json`.
- Sensible option order (frequency or alphabetical), and no empty-value option
  masquerading as a label.

### Common mistake

Auto-submitting on `change` for a sort or country selector without the
`accessibility.refresh_page` warning. It works flawlessly with a mouse and is
unusable with a keyboard: the customer presses Down once, the page reloads, and
their selection is the option they were passing through, not the one they
wanted.

---

## Checkbox / Radio

**Class primitives.** There is no `ebajra-checkbox.liquid` and no
`ebajra-radio.liquid`. You write the markup; the stylesheet does the rest.

Checkbox is for **independent booleans**; radio is for **one choice from a small
mutually exclusive set**.

### Use them for

- Checkbox: terms acceptance, marketing opt-in, a filter facet, "this is a gift".
- Radio: shipping method, two or three variant options, a small sort choice.

### Do not use them for

- **Radio with more than about seven options.** Use [Select](#select).
- **Radio with one option.** A single radio cannot be unchecked. Use a checkbox.
- **A checkbox that navigates or acts immediately.** That is a [Button](#button),
  or an IconButton with `aria-pressed`.
- **Swatches.** A colour swatch needs its own visual treatment; build it on top
  of the radio's semantics, not by restyling this primitive into something
  unrecognisable.

### Markup

The `<label>` **is** the control — wrapping the input is what makes the whole
44px row a hit target rather than just the 20px box.

```liquid
{%- comment -%}
  `customer.register.accepts_marketing` does not exist in locales/en.default.json.
  Add it there first — the namespace currently holds only title, first_name,
  last_name, email, password and submit. See docs/ui-discipline.md §12.
{%- endcomment -%}
{%- assign optin_label = 'customer.register.accepts_marketing' | t -%}

<label class='ebajra-checkbox' for='accepts-marketing'>
  <input
    type='checkbox'
    id='accepts-marketing'
    name='customer[accepts_marketing]'
    value='true'
  >
  {{ optin_label }}
</label>
```

Radios — note the fieldset, which is the caller's job. The legend text is another
key you would have to add; `sections.cart` has no `shipping_method`.

```liquid
{%- assign method_label = 'sections.cart.shipping_method' | t -%}

<fieldset class='ebajra-stack' style='--ebajra-stack-gap: var(--ebajra-space-sm)'>
  <legend class='ebajra-field__label'>{{ method_label }}</legend>
  {%- for rate in shipping_rates -%}
    <label class='ebajra-radio' for='rate-{{ forloop.index }}'>
      <input
        type='radio'
        id='rate-{{ forloop.index }}'
        name='shipping_rate'
        value='{{ rate.handle | escape }}'
        {% if forloop.first %}
          checked
        {% endif %}
      >
      {{ rate.title }}
    </label>
  {%- endfor -%}
</fieldset>
```

### Class API

| Selector                                                   | Part                                                                           |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `.ebajra-checkbox` / `.ebajra-radio`                       | Root `<label>` wrapping the input and its text. Carries the 44px `min-height`. |
| `.ebajra-checkbox input[type='checkbox']`                  | **The native input, styled directly.** 20px box, `appearance: none`.           |
| `.ebajra-radio input[type='radio']`                        | Same, at pill radius.                                                          |
| `.ebajra-checkbox input[type='checkbox']::before`          | The tick, drawn with `clip-path`. Scales from 0 to 1 on `:checked`.            |
| `.ebajra-radio input[type='radio']::before`                | The dot.                                                                       |
| `.ebajra-checkbox:has(input:disabled)` / `.ebajra-radio:…` | Dims the label with its control.                                               |

There are **no** `__input`, `__indicator` or `__label` classes and no
`--disabled` modifier. Writing `<span class="ebajra-radio__indicator">` gets you
an unstyled inline span, because that class has no rule anywhere.

The reason is worth knowing: the native input **is** the indicator. There is no
parallel `<span>` to keep in sync, and the input keeps its own focus,
hit-testing, form association and screen-reader semantics.

### Accessibility contract

**Guaranteed**

- The native `<input type="checkbox">` / `<input type="radio">` is present,
  focusable, and in the accessibility tree — because it was never hidden in the
  first place. It is `appearance: none` and restyled, not clipped, so none of
  the usual visually-hidden-input pitfalls apply.
- Minimum 44px target height on the row, and the text is part of the target
  because the root is a `<label>`.
- The checked state is carried by the drawn mark **and** by an accent fill, so it
  survives an engine that declines to render a pseudo-element on a form control.
  The mark is an enhancement, never the only signal.
- Focus ring on `:focus-visible` of the real input.
- Radio group arrow-key navigation and roving focus come from the platform,
  because these are real radios.

**Your responsibility**

- **Wrapping a radio group in `<fieldset>` + `<legend>`.** Nothing here can know
  the group exists. Without the fieldset, a screen reader announces "Standard,
  radio button, 1 of 3" with no idea that the question was "Shipping method".
  This is the single most-skipped requirement in this document.
- Giving every control in a loop a unique `id`, and matching it in the `<label
for>`. Duplicate ids break the association silently, and clicking one label
  toggles a different control.
- Using one `name` for the whole radio group and different `name`s for unrelated
  checkboxes.
- Translating the label text and any hint — including labels that come from
  merchant data.
- Wiring your own `aria-describedby` if you add a hint. There is no snippet doing
  it for you here.
- Error messaging for the group. A required-checkbox error belongs next to the
  fieldset, in a region you own.

### Common mistake

Rendering radios without a `<fieldset>` and `<legend>`, then adding `aria-label`
to each input to compensate. That labels the options individually but never
states the question, so the group has no accessible name and the options arrive
without context. Use the fieldset; it is three lines.

---

## Card

### Use it for

A self-contained preview that links somewhere: a product card, an article
teaser, a collection tile.

### Do not use it for

- **Page layout.** Card is content-shaped. Use [Surface](#surface) for a plain
  panel, or [Stack](#stack)/[Grid](#grid) for arrangement.
- **A container with two or more independent actions**, if you also want
  `--interactive`. See the mistake below.
- **A boxed paragraph.** If it has no media and no destination, it is a Surface.

### Render call

Card takes a **Shopify image object**, not captured markup. It calls
[Media](#media) itself, which is what keeps the srcset ladder and the intrinsic
dimensions consistent across every card in the theme.

```liquid
{%- assign card_text = product.description | strip_html | truncatewords: 20 -%}

{%- capture card_footer -%}
  {% render 'ebajra-badge', label: sale_label, variant: 'solid', size: 'sm' %}
{%- endcapture -%}

{% render 'ebajra-card',
  href: product.url,
  title: product.title,
  text: card_text,
  image: product.featured_image,
  image_alt: '',
  ratio: 1,
  sizes: '(min-width: 990px) 25vw, 50vw',
  loading: 'lazy',
  badge: product.type,
  footer: card_footer,
  heading_level: 'h3',
  interactive: true,
  class: 'collection__card'
%}
```

Note `card_text` is hoisted. A filter inside a `{% render %}` argument does not
parse as part of the argument — see [Conventions](#conventions) — and here the
consequence is that the card receives the raw HTML description, escapes it, and
renders visible literal `<p>` tags at full length in every cell of the grid.

### Parameters

| Parameter       | Type                       | Default | Notes                                                                                                                                                                   |
| --------------- | -------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `href`          | string                     | —       | Destination. Its presence is what makes the card a link target.                                                                                                         |
| `title`         | string                     | —       | Heading text. Escaped. Carries the link when `href` is set, so it should name the destination.                                                                          |
| `text`          | string                     | —       | Body copy, in `__text`. **Escaped** — it is a string, not a markup slot. Long-form rich content belongs in [Prose](#prose).                                             |
| `image`         | Shopify image object       | —       | Forwarded to [Media](#media) along with `image_alt`, `ratio`, `sizes` and `loading`. There is no `media` parameter and no captured-markup slot.                         |
| `image_alt`     | string                     | —       | Overrides the image object's own alt. Pass `''` when the title already conveys the meaning — on a linked card it usually does, and a duplicate announcement is noise.   |
| `ratio`         | number \| `'adapt'`        | `1`     | Width ÷ height. `1.777` is 16:9. See [Media](#media) — this is a **number**, not `'16/9'`.                                                                              |
| `sizes`         | string                     | `100vw` | srcset sizes. The default over-fetches in any grid; pass a real value.                                                                                                  |
| `loading`       | `lazy` \| `eager`          | `lazy`  | `eager` only for a card above the fold on first paint.                                                                                                                  |
| `badge`         | string                     | —       | Short status text. Escaped. Rendered as `.ebajra-badge.ebajra-badge--solid` over the media when there is media, and above the title when there is not.                  |
| `footer`        | string (markup)            | —       | Raw markup slot, emitted last, above the stretched-link overlay. Buttons and prices live here. **Emitted unescaped** — the caller owns its safety.                      |
| `interactive`   | boolean                    | derived | Defaults to "true if `href` is set". Pass `false` on a linked card to keep the link but drop the overlay, which restores text selection.                                |
| `heading_level` | `'h2'` \| `'h3'` \| `'h4'` | `'h3'`  | **Strings, not integers.** `heading_level: 3` is downcased to `"3"`, fails the allowlist, and silently falls back to `h3` — which hides the bug until you ask for `h2`. |
| `class`         | string                     | —       | Extra class names, e.g. `'ebajra-card--flush'`.                                                                                                                         |

**Not parameters.** `media`, `flush`, `data`, `attributes`, `id`. Flush is a
class: pass `class: 'ebajra-card--flush'`.

### The three link strategies

Decided by the snippet, and worth knowing because the middle case surprises
people:

| `href` | `title` | `footer` | Result                                                                   |
| ------ | ------- | -------- | ------------------------------------------------------------------------ |
| set    | set     | any      | **Stretched.** Anchor on the heading, `::after` overlay across the card. |
| set    | blank   | blank    | **Wrapped.** The card element itself is the anchor.                      |
| set    | blank   | present  | **Plain.** No link at all.                                               |

The wrapped case is only safe because an empty footer is the checkable condition
under which no other interactive content can exist. With a footer present and no
title, the card renders unlinked rather than emitting invalid markup — a card
that is less clickable than intended is a visual defect, and a card that nests
interactive content inside an anchor is a barrier.

### Class API

| Class                                                    | Part                                                                                                                                                                                                                                              |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.ebajra-card`                                           | Root. Flex column, `--ebajra-radius-surface`, a real `--ebajra-border`, **no shadow at rest**, `overflow: hidden` so the media clips to the card's radius.                                                                                        |
| `.ebajra-card__media`                                    | Media slot, on `--ebajra-surface-contrast`.                                                                                                                                                                                                       |
| `.ebajra-card__media .ebajra-badge`                      | Absolutely positioned over the media, inset by `--ebajra-space-sm`. Deliberately no `z-index`: a positioned element already paints above the image, and raising it would punch a dead spot into the card's click target.                          |
| `.ebajra-card__body`                                     | `--ebajra-space-lg` padding, `--ebajra-space-sm` gap.                                                                                                                                                                                             |
| `.ebajra-card__title`                                    | The heading. Contains the `<a>` when the link is stretched.                                                                                                                                                                                       |
| `.ebajra-card__title a`                                  | `color: inherit`, no underline — underlined on hover instead, which fires from anywhere on the card because the overlay belongs to this anchor. Without this rule the link falls through to the UA stylesheet and paints in default browser blue. |
| `.ebajra-card__text`                                     | Supporting copy at `--ebajra-alpha-muted`, capped to `--ebajra-measure-narrow`.                                                                                                                                                                   |
| `.ebajra-card__footer`                                   | `margin-block-start: auto`, so cards of unequal text length still align their actions, and one `z-index` step above the overlay so its controls stay clickable.                                                                                   |
| `.ebajra-card--interactive`                              | Hover: 2px lift, `--ebajra-elevation-3`, stronger border. Active: no lift, elevation-1.                                                                                                                                                           |
| `.ebajra-card--interactive .ebajra-card__title a::after` | The stretched-link overlay: `inset: 0` at `--ebajra-z-raised`.                                                                                                                                                                                    |
| `.ebajra-card--flush`                                    | Zeroes body and footer padding.                                                                                                                                                                                                                   |

### Accessibility contract

**Guaranteed**

- The title is a real heading element at the level you asked for.
- With a stretched link, the anchor lives on the **title text**, so the
  accessible name is the title. The card-wide clickable area is an `::after`
  overlay on that same link — one link, one name, one tab stop. It is not a
  `<div onclick>` and not a wrapper `<a>` swallowing the whole subtree.
  Nesting interactive content inside an anchor is invalid HTML that browsers
  _recover_ from, each differently: the outer link's accessible name becomes the
  entire text content of the card, inner controls may or may not receive focus,
  and activating an inner control can activate the outer link too.
- The footer sits above the overlay on its own stacking context, so its controls
  stay independently clickable and focusable.
- The hover elevation change is paired with `:focus-within`, so keyboard users
  get the same affordance — and the hover and active rules **restate the focus
  ring alongside their elevation**, because `box-shadow` is a single property and
  would otherwise replace it. Without that, a keyboard user tabbing through a
  grid with the pointer resting on one card would have no visible indicator at
  all (WCAG 2.4.7).
- Elevation uses `--ebajra-shadow` (the scheme's shadow colour), so depth stays
  visible on dark schemes instead of casting black on near-black.
- Under `prefers-reduced-motion`, the hover lift is removed outright while the
  shadow change remains — a state difference, not motion.

**Your responsibility**

- **`heading_level` keeps the document outline valid**, and it must be a
  **string**. The primitive emits what you ask for. A grid of `<h2>` cards under
  an `<h2>` section title is a broken outline, and skipping from `<h2>` to
  `<h4>` is worse.
- **Exactly one interactive element inside an interactive card.** See below.
- Translating `title`, `text` and `badge` where they are not merchant data.
- `alt` text on the media, via `image_alt`. Card does not generate it.
- Making the link text meaningful on its own. A card list read out of context is
  a list of link names; "Read more" x 12 is useless.
- Accepting the one real cost of the overlay: text inside the card cannot be
  selected with the mouse. Cards holding text a customer might want to copy
  should get `interactive: false` and an ordinary link.

### Common mistake

Putting a "Quick add" button inside a card with `interactive: true`. The
stretched-link `::after` covers the entire card, including the button, so the
button becomes unclickable by mouse while remaining perfectly reachable by
keyboard — which means it passes every keyboard test and fails for every real
customer. Choose one: either `interactive: false` and an explicit link, or move
the button outside the card. (The overlay also blocks text selection inside the
card, which is the second symptom people report.)

---

## Surface

### Use it for

A visually distinct panel: a summary box, a callout, a drawer body, a sticky
footer bar, a form background.

### Do not use it for

- **A semantic region.** Surface is presentation only — a `<div>` with a
  background. If the region is a landmark, pass a `tag` and give it an
  accessible name yourself.
- **A content preview with a destination.** That is [Card](#card).
- **Changing the colour palette.** Surface tints; it does not re-scheme. See
  below.

### Markup

**Class primitive.** There is no `ebajra-surface.liquid`; apply the class to the
element the region already needs.

```liquid
<aside class='ebajra-surface ebajra-surface--raised' aria-labelledby='cart-summary-heading'>
  <h2 id='cart-summary-heading'>{{ 'sections.cart.title' | t }}</h2>
  …
</aside>
```

### Class API

| Class                       | Effect                                                                                                                                |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `.ebajra-surface`           | Base. `rgb(var(--ebajra-surface))` background, text at `--ebajra-alpha-default`, `--ebajra-radius-surface`, `box-sizing: border-box`. |
| `.ebajra-surface--raised`   | `--ebajra-elevation-2`. Sits above the page.                                                                                          |
| `.ebajra-surface--sunken`   | `rgb(var(--ebajra-surface-contrast))`, no shadow. A recessed well.                                                                    |
| `.ebajra-surface--bordered` | `border: var(--ebajra-border)`, no shadow. The quiet option.                                                                          |

Modifiers are mutually exclusive — pick one. Combining `--raised` and
`--bordered` produces a shadowed, outlined box that reads as a mistake.

**Surface has no padding.** The base class sets `box-sizing`, `border-radius`,
`background-color` and `color`, and nothing else. That is deliberate: a panel's
inset depends on what is in it, and a class that assumed one would be fought at
half the call sites. Add it yourself from the space scale, or put a
[Stack](#stack) inside.

```liquid
<div class='ebajra-surface ebajra-surface--sunken' style='padding: var(--ebajra-space-xl)'>
```

### Accessibility contract

**Guaranteed**

- Background and foreground are taken from the **current colour scheme**, so a
  Surface inside `.color-scheme-3` picks up scheme 3's palette. That works only
  because colour tokens are re-declared per scheme — see
  `docs/ui-discipline.md` §3.
- `--sunken` uses `--ebajra-surface-contrast`, a scheme-provided value, so the
  contrast between the well and the page survives a palette change instead of
  collapsing on dark schemes the way a hardcoded grey does.
- Elevation is tinted with the scheme's shadow colour.

**Your responsibility**

- **The element and its name.** Because this is a class, the tag is yours. A
  `<section>` with no accessible name is not exposed as a landmark by most screen
  readers: add `aria-labelledby` pointing at a real heading, or use a plain
  `<div>`.
- Contrast of whatever you put inside. Surface guarantees its own background is
  scheme-correct; it cannot check the contrast of the markup you nest.
- Not nesting `--sunken` inside `--sunken`. The second one has nothing left to
  contrast against.

### Common mistake

Reaching for Surface to change the colour palette of a region. It does not do
that — it uses the palette it finds. To change palettes, put Dawn's
`color-{{ scheme.id }}` class on the element (which is what section settings
already emit), and the eBajra colour tokens re-resolve against it automatically.

---

## Badge

### Use it for

A short, non-interactive status or category marker attached to something else:
"Sale", "Sold out", "New", "3 items", "Ships free".

### Do not use it for

- **Anything clickable.** A clickable badge is a [Button](#button) with
  `size: 'sm'`, or a link. Badges have no hit area and no focus style.
- **Long text.** More than two or three words is a sentence; put it in the body.
- **A count that must be announced when it changes.** The badge is the visual;
  the announcement is a live region you own.

### Render call

```liquid
{%- assign sold_out_label = 'products.product.sold_out' | t -%}

{% render 'ebajra-badge',
  label: sold_out_label,
  variant: 'outline',
  size: 'sm',
  icon: 'icon-error',
  id: 'card-badge-1',
  class: 'card__badge',
  data: 'data-badge-kind="stock"'
%}
```

### Parameters

| Parameter | Type                 | Default   | Notes                                                                                                                                           |
| --------- | -------------------- | --------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `label`   | string               | —         | **Required.** Already translated. Badges are always text. Blank renders an HTML comment and no element.                                         |
| `variant` | `solid` \| `outline` | `outline` | Anything unrecognised becomes `outline`. `outline` is the quieter of the two, and a grid where every card shouts has no emphasis left to spend. |
| `size`    | `sm` \| `md`         | `md`      | `md` emits no modifier. `sm` exists for badges overlaid on media, where the badge must not out-weigh the image.                                 |
| `icon`    | string (asset name)  | —         | `'icon-error'` or `'icon-error.svg'`. Rendered before the label, `aria-hidden`.                                                                 |

### Class API

| Class                    | Effect                                                                                                                                                 |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `.ebajra-badge`          | The **tonal base**: `rgba(var(--ebajra-text), var(--ebajra-alpha-hover-wash))` background, text at `--ebajra-alpha-default`, `--ebajra-tracking-wide`. |
| `.ebajra-badge--solid`   | `--ebajra-accent` fill, `--ebajra-on-accent` label.                                                                                                    |
| `.ebajra-badge--outline` | Transparent fill, `border-color: rgba(var(--ebajra-text), var(--ebajra-alpha-border-strong))`.                                                         |
| `.ebajra-badge--sm`      | `--ebajra-text-size-2xs` (11px), tighter inline padding, tracking back to normal.                                                                      |

**The tonal base is not reachable through the render form.** `variant` defaults
to `outline` and coerces anything unrecognised to `outline`, so
`{% render 'ebajra-badge', label: … %}` gives you a bordered chip, not a tonal
one. If you want the tonal treatment, apply `.ebajra-badge` directly:

```liquid
<span class='ebajra-badge'>{{ sale_label }}</span>
```

Badge icons are sized one step below the control scale (`--ebajra-icon-sm`,
12px), because a badge is a label and its icon should read as punctuation rather
than as a second focal point.

### Accessibility contract

**Guaranteed**

- The badge is **text**, so its meaning survives with colour removed — WCAG
  1.4.1 by construction. There is no icon-only or dot-only badge in this API,
  deliberately.
- Text sits at or above `--ebajra-alpha-default` (9.7:1). The tonal background
  is a wash of the text colour, so it darkens on dark schemes rather than
  disappearing.
- Not focusable and not announced as interactive.
- Any `icon` is `aria-hidden="true"`, so a badge never announces twice.

**Your responsibility**

- **Translating `label`.** Badges are the most frequently hardcoded strings in
  any theme.
- **Announcing changes.** A badge that appears after an AJAX cart update is
  silent to a screen reader. Put the count in a region you control with
  `aria-live="polite"`, or render a [VisuallyHidden](#visuallyhidden) sentence
  alongside it.
- **Association.** A badge floating over a product image is visually associated
  and programmatically orphaned. Either place it inside the card's heading link
  text, or add a visually hidden clarifier: "Sold out" becomes
  "Blue T-shirt, sold out".
- Not letting a `--solid` badge's `--ebajra-accent` background sit under text
  that is not `--ebajra-on-accent`. The pairing is what guarantees contrast.

### Common mistake

Using a bare coloured dot or a coloured badge with no text for stock status.
Desaturate the screenshot: if "in stock" and "low stock" become identical, the
information does not exist for a colour-blind customer, and it never existed for
a screen-reader user. Every badge carries words.

---

## Stack

**Class primitive.** `<div class="ebajra-stack">`. There is no snippet.

### Use it for

Vertical flow with one consistent gap: form fields, a heading plus paragraph plus
button, a list of cart lines, anything reading top to bottom.

### Do not use it for

- **A single child.** No gap to distribute; use margin or nothing.
- **Horizontal arrangement.** That is [Cluster](#cluster).
- **Two-dimensional layout.** That is [Grid](#grid).

### Markup

```liquid
<div class='ebajra-stack' style='--ebajra-stack-gap: var(--ebajra-space-lg)'>
  {% render 'ebajra-field', id: 'first', name: 'first', label: first_label %}
  {% render 'ebajra-field', id: 'last', name: 'last', label: last_label %}
</div>
```

The tag is yours. A list of things should be a `<ul>` with `<li>` children, so a
screen reader announces "list, 5 items"; a group of form controls should be a
`<fieldset>`.

### Class API

`.ebajra-stack` only. No modifiers — the gap is a property, not a variant.

| Property             | Default                  |
| -------------------- | ------------------------ |
| `--ebajra-stack-gap` | `var(--ebajra-space-md)` |

There is no `--ebajra-stack-align`. If children should not stretch, that is a
different display mode and you should write it.

### How it is implemented, and why it matters

The **owl selector**, not flex `gap`:

```css
.ebajra-stack > * + * {
  margin-block-start: var(--ebajra-stack-gap);
}
```

`gap` would force a `display` value onto the container, which makes
`.ebajra-stack` unusable on anything that already has one — a grid item, a float
container, a `<details>`, a `<fieldset>`. Putting the space on the children
instead means the stack composes with whatever the element already is. The `+`
also means the first child never gets a leading margin, so a stack drops into a
padded box without doubling its top space.

**The consequence you must know about: these are margins, and margins collapse.**

There is no `> * { margin-block: 0 }` reset here, so a child that carries its own
vertical margin — a `<p>` in Dawn's `rte` rules carries `1.5rem` — collapses with
the applied `margin-block-start` and the larger of the two wins. Setting
`--ebajra-stack-gap: var(--ebajra-space-sm)` (8px) between two paragraphs gets
you 15px, and no amount of turning the knob down will move it. Reset the child
margins, or use an element that has none.

The first child's own `margin-block-start` also still applies, and with no
padding or border on the stack it collapses **through** the container. If a stack
appears to have stray space above it, that is what happened.

[Prose](#prose) uses the same owl but **does** reset child margins, which is why
it does not have this behaviour.

---

## Cluster

**Class primitive.** `<div class="ebajra-cluster">`. There is no snippet.

### Use it for

A wrapping horizontal row of items of unequal width: tag lists, button rows,
filter chips, meta rows (price, rating, availability), a card footer.

### Do not use it for

- **Equal-width columns.** That is [Grid](#grid).
- **Push-apart layouts.** A header with a logo left and nav right is
  `justify-content: space-between` on its own flex row; Cluster is for items that
  flow together.
- **Content that must not wrap.** Cluster wraps. That is the point.

### Markup

```liquid
<div class='ebajra-cluster' style='--ebajra-cluster-gap: var(--ebajra-space-sm)'>
  {% render 'ebajra-badge', label: new_label %}
  <span>{{ product.price | money }}</span>
</div>
```

### Class API

`.ebajra-cluster` only.

| Property               | Default                  |
| ---------------------- | ------------------------ |
| `--ebajra-cluster-gap` | `var(--ebajra-space-sm)` |

`align-items: center` is fixed, and `justify-content` is not set at all — there
are no `--ebajra-cluster-align` / `--ebajra-cluster-justify` knobs. If you need
`space-between` or top alignment, write that rule in your own stylesheet on your
own class alongside `.ebajra-cluster`, or use a plain flex row. A cluster whose
alignment is configurable is just a flex container with extra steps.

### Accessibility contract

**Guaranteed**

- `flex-wrap: wrap`, so the row reflows into more rows instead of overflowing —
  §10.3 of `docs/ui-discipline.md` by construction. This is the difference
  between Cluster and a hand-rolled flex row, and it is why a Cluster survives
  320px and 200% zoom.
- Uses `gap`, so wrapped rows are spaced correctly with no negative-margin hack
  leaking outside the container.
- No DOM reordering: reading order matches visual order.

**Your responsibility**

- Long unbreakable children. Cluster wraps _between_ items, not inside one. A
  40-character unbroken token still overflows; add `overflow-wrap: anywhere` or
  `min-width: 0` to that child.
- Semantics of the group. A row of filter chips is a list; wrap it in `ul`/`li`.
- Keeping every interactive child at 44px, including after wrapping — targets
  that are adjacent on one line may end up stacked, and they must not overlap.

### Common mistake

Using Cluster for a two-item "label left, value right" row and reaching for
`space-between`. At narrow widths the two items wrap onto separate lines and
`space-between` does nothing, so the layout silently changes meaning. For
label/value pairs use a `<dl>`, or a Grid with two columns.

---

## Grid

**Class primitive.** `<ul class="ebajra-grid">`. There is no snippet.

### Use it for

Repeating items of equal width that should reflow by available space rather than
by breakpoint: product grids, collection lists, blog indexes, image galleries.

### Do not use it for

- **Fewer than three items**, usually. A Cluster or a Stack is simpler.
- **Items of deliberately different sizes.** Write a bespoke `grid-template`.
- **Page-level column layout** (sidebar plus main). That is a two-column
  template, not this.

### Markup

```liquid
<ul class='ebajra-grid' style='--ebajra-grid-min: 30rem; --ebajra-grid-gap: var(--ebajra-space-2xl)'>
  {%- for product in collection.products -%}
    <li>
      {% render 'ebajra-card', title: product.title, href: product.url, image: product.featured_image %}
    </li>
  {%- endfor -%}
</ul>
```

### Class API

`.ebajra-grid` only.

| Property            | Default                                           |
| ------------------- | ------------------------------------------------- |
| `--ebajra-grid-min` | `calc(var(--ebajra-control-min-w) * 2)` = `24rem` |
| `--ebajra-grid-gap` | `var(--ebajra-space-xl)` (20px)                   |

The default floor is **two control widths** — narrower than that and a card's own
buttons start to wrap.

### Accessibility contract

**Guaranteed**

- Column count is intrinsic, from:

  ```css
  grid-template-columns: repeat(auto-fit, minmax(min(var(--ebajra-grid-min), 100%), 1fr));
  ```

  The `min(…, 100%)` is load-bearing. Without it, a `24rem` (240px) floor
  overflows a 320px viewport once the gutter is subtracted, because a grid track
  never shrinks below its minimum — and the whole page scrolls sideways. With it,
  the column collapses to the container width and nothing overflows at any size.
  This is why you use the primitive rather than writing the line yourself.

- It reflows on **content width, not viewport width**, so it behaves correctly
  inside a sidebar or a drawer as well as full-bleed.
- No breakpoints, so there are no untested intermediate widths (§8).
- Source order is visual order — `auto-fit` fills left to right, top to bottom.

**Your responsibility**

- A `<ul>` when the content is a list, with `<li>` children. Otherwise the count
  is not announced.
- Each child managing its own internal overflow. Grid guarantees the _track_
  fits; a wide table inside a cell still needs `min-width: 0` on the cell and
  `overflow-x: auto` on the wrapper.
- Choosing `--ebajra-grid-min` from the scale, and sanity-checking the result at
  320px, 750px and 990px. A floor of `30rem` gives one column on a phone and an
  awkward two on a tablet.

### Common mistake

Copying the grid line into bespoke CSS and dropping the `min()`:
`minmax(24rem, 1fr)`. It looks correct on every desktop viewport and produces
horizontal scroll on every phone. If you are hand-writing a grid, copy the whole
expression — **including `auto-fit`**. `auto-fit` collapses empty tracks, so two
cards in a wide container stretch to fill it; `auto-fill` keeps the empty tracks
and leaves the two cards huddled at the left. Both look fine in isolation and
look like a bug side by side on the same page.

---

## Container

**Class primitive.** `<div class="ebajra-container">`. There is no snippet.

### Use it for

The outermost horizontal wrapper of a section: constrain to the merchant's page
width and apply the responsive gutter.

### Do not use it for

- **Nested wrapping.** One Container per section, at the top.
- **Constraining text width.** That is [Prose](#prose) and `--ebajra-measure`.
- **Full-bleed sections.** A section with an edge-to-edge background puts the
  background on the outer element and the Container inside it.

### Markup

```liquid
<section class='color-{{ section.settings.color_scheme }} gradient'>
  <div class='ebajra-container'>
    <h2>{{ section.settings.heading }}</h2>
    …
  </div>
</section>
```

### Class API

`.ebajra-container` only. There are no width variants and no
`--ebajra-container-max` / `--ebajra-container-gutter` knobs:

```css
.ebajra-container {
  box-sizing: border-box;
  width: 100%;
  max-width: var(--ebajra-page-max);
  margin-inline: auto;
  padding-inline: var(--ebajra-gutter);
}
```

`--ebajra-page-max` is `var(--page-width, 120rem)` — merchant-controlled, and
`1400` in the eBajra preset. `--ebajra-gutter` steps `1.5rem` → `5rem` at 750px →
`7rem` at 990px, in the token layer, so this class needs no media query of its
own.

For a narrower block **inside** a page-width section, set `max-width` on that
block. Do not nest a second Container.

### Accessibility contract

**Guaranteed**

- Padding, not margin, for the gutter, so a child with a background still shows
  its background inside the safe area.
- The gutter never disappears: content is not flush to the viewport edge at any
  width, which matters for both readability and thumb reach.
- `max-width` plus `margin-inline: auto` — no transforms, no negative margins, so
  nothing escapes the viewport.
- The gutter is **inside** the max-width, the same construction as Dawn's
  `.page-width`, and it takes Dawn's own values below 990px so the content edges
  agree on phone and tablet.

**Above 990px the two diverge, deliberately.** The token layer takes
`--ebajra-gutter` to `7rem` for the brand's wider desktop margins; Dawn's
`.page-width` has no third step and stays at `5rem`. So a template that stacks
an upstream section against an eBajra one shows a `2rem` step in the content edge
at that boundary on desktop. If that seam matters on a given page, wrap the
upstream section's content in `.ebajra-container` rather than trying to meet it
halfway.

**Your responsibility**

- **Not nesting Containers.** Two Containers means two gutters and content that
  looks mysteriously inset on mobile.
- Landmark structure. Container is a presentational `div`; the `<section>` /
  `<main>` and its accessible name are yours.
- Full-bleed handling. If the background must reach the viewport edge, the
  background element wraps the Container, not the other way round.

### Common mistake

Adding `padding-inline` to a section _and_ using a Container inside it, then
"fixing" the doubled gutter with a negative margin. Negative margins are the most
reliable source of horizontal overflow in a theme. Remove the outer padding
instead.

---

## Media

### Use it for

Any **Shopify image** that must hold a stable aspect ratio: product images, card
thumbnails, banners.

### Do not use it for

- **Anything that is not a Shopify image object.** The snippet renders nothing at
  all when `image` is blank. For a video, an iframe or a model viewer, use the
  class form below.
- **Icons.** Those are inline SVGs, sized with `--ebajra-icon-*`.
- **Decorative CSS backgrounds.** Use `background-image`.
- **An image whose natural aspect ratio must be preserved exactly.** Media
  enforces a ratio and crops with `object-fit: cover` — unless you pass
  `ratio: 'adapt'`, which is the only value that guarantees no cropping.

### Render call

```liquid
{% render 'ebajra-media',
  image: product.featured_image,
  alt: product.featured_image.alt,
  ratio: 1,
  sizes: '(min-width: 990px) 25vw, (min-width: 750px) 33vw, 50vw',
  loading: 'lazy',
  class: 'card__image'
%}
```

### Parameters

| Parameter | Type                 | Default     | Notes                                                                                                                                                                                                                                                                                 |
| --------- | -------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `image`   | Shopify image object | —           | **Required.** Anything that responds to `.width` / `.height` / `.alt` and accepts `image_url`: `product.featured_image`, `article.image`, `media.preview_image`, an `image_picker` setting, a `file_reference` metafield's `.value`. Blank renders nothing, so callers need no guard. |
| `ratio`   | number \| `'adapt'`  | `1`         | **Width divided by height, as a number.** `1.777` is 16:9, `0.75` is 4:3 portrait. `'adapt'` inherits the image's own ratio. Anything unparseable falls back to `1`.                                                                                                                  |
| `sizes`   | string               | `100vw`     | The CSS width the image will occupy. The default can only over-fetch, never blur — pass a real value whenever the box is not full-bleed. In a three-up grid this is typically a 3–4× bytes reduction.                                                                                 |
| `loading` | `lazy` \| `eager`    | `lazy`      | Allowlisted, not passed through: `loading="true"` would be treated as `eager` by the HTML spec's invalid-value default, which is the opposite of what a caller writing that typo intended.                                                                                            |
| `alt`     | string               | `image.alt` | Pass `''` — a real empty string — to mark the image decorative. `nil` and `''` are deliberately distinguished, so `alt: ''` is not silently replaced by the image's own alt.                                                                                                          |
| `class`   | string               | —           | Appended to the wrapper.                                                                                                                                                                                                                                                              |

**Not parameters.** `fit`, `widths`, `fetchpriority`, `content`, `id`, `data`.
`object-fit: cover` is fixed in CSS, the srcset ladder is built by the snippet,
and there is no markup slot.

### `ratio` is a number

This is the mistake to look out for, because it is silent:

```liquid
{%- comment -%} WRONG — renders a 1:1 square {%- endcomment -%}
{% render 'ebajra-media', image: hero, ratio: '16/9' %}

{%- comment -%} Correct {%- endcomment -%}
{% render 'ebajra-media', image: hero, ratio: 1.777 %}
```

The snippet parses `ratio` with `| times: 1.0`, which yields `0` for the string
`"16/9"` — it matches neither the integer nor the decimal pattern — and the
`if parsed_ratio > 0` guard then rejects it and falls back to `1`. A 16:9 hero
comes out square with roughly 44% cropped off the top and bottom, with no error
anywhere.

The guard exists because `ratio` reaches this snippet from theme settings and
section blocks, where a merchant can leave it empty. An unguarded value lands in
the style attribute and produces `aspect-ratio: ;`, which is dropped silently and
collapses the box to zero height.

### Non-image media

For a video, an iframe or a model viewer, use the class directly. The stylesheet
selects the child by element, so anything you nest is sized correctly:

```liquid
<div class='ebajra-media' style='--ebajra-media-ratio: 1.777'>
  {{ section.settings.video | video_tag: controls: true }}
</div>
```

### Class API

| Class           | Part                                                                                                                               |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `.ebajra-media` | Ratio box. `aspect-ratio: var(--ebajra-media-ratio)`, `--ebajra-radius-media`, `overflow: hidden`, on `--ebajra-surface-contrast`. |

| Property               | Default                                     |
| ---------------------- | ------------------------------------------- |
| `--ebajra-media-ratio` | `1` (the snippet sets it inline per render) |

Direct `img`, `svg`, `video` and `iframe` children get `width: 100%`,
`height: 100%`, `border: 0` and `object-fit: cover`. There is no
`--ebajra-media-fit` and no `--ebajra-media-radius`.

### Accessibility contract

**Guaranteed**

- The ratio box reserves space before the image loads, **and** the `<img>` carries
  its true intrinsic `width`/`height` attributes — two independent defences, so a
  browser that has not yet applied our stylesheet still reserves a box of the
  correct shape rather than a zero-height line. This is Cumulative Layout Shift,
  a Core Web Vital, and a real usability problem: content jumping under a finger
  mid-tap.
- Images render through Shopify's `image_url` filter and the Shopify CDN. No
  third-party image host, no external optimiser — the backend rule applies to
  assets too.
- The srcset ladder is filtered against the source's true width, and always ends
  with the source's own width. Requesting a width larger than the original makes
  the CDN return the original, so the candidate would advertise a width it does
  not have and the browser would pick it for a viewport it cannot serve. The
  ceiling is the CDN's own 5760px.
- `decoding="async"`, so decoding does not block the main thread.

**Your responsibility**

- **`alt` text. The primitive cannot write it and will not invent it.**
  - Decorative, or already described by adjacent text: `alt: ''` — a real
    decision meaning "skip this". Omitting `alt` entirely is different and worse:
    screen readers fall back to reading the filename.
  - Informative: describe what matters _in this context_. The same photo needs
    different alt text on a product page and in a blog post.
  - Never start with "Image of".
- **`loading: 'eager'` on the LCP image.** Lazy-loading the hero is a measurable
  performance regression and the default here is `lazy`. There is no
  `fetchpriority` parameter; if you need it, add it to the snippet.
- Accurate `sizes`. A `100vw` default on a quarter-width card downloads four
  times the pixels needed.
- Video: captions, no autoplay with sound, and a visible pause control if it
  autoplays at all (WCAG 2.2.2 — anything moving for more than five seconds needs
  a way to stop it).
- Choosing a `ratio` that does not crop the subject out. `cover` crops from the
  centre.

### Common mistake

Leaving `loading: 'lazy'` on the first hero image because it is the default. The
browser then discovers the most important image on the page last. Every
above-the-fold image needs `loading: 'eager'`.

---

## Skeleton

**Class primitive.** `<div class="ebajra-skeleton">`. There is no snippet, and
that matters here more than elsewhere — see the accessibility contract.

### Use it for

A placeholder for content whose **size is known before it arrives**: a card grid
loading via the Section Rendering API, a cart drawer refreshing, predictive
search results.

### Do not use it for

- **Unknown-size content.** A skeleton that does not match the real layout causes
  a jarring reflow — worse than a spinner.
- **Waits under ~300ms.** A flash of skeleton reads as a glitch.
- **Long or indeterminate waits.** Use a real progress indicator with text.
- **Error and empty states.** Those are content, not loading.

### Markup

```liquid
<div class='ebajra-card' aria-busy='true'>
  <div class='ebajra-skeleton' aria-hidden='true' style='height: 24rem'></div>
  <div class='ebajra-card__body'>
    <div class='ebajra-skeleton' aria-hidden='true' style='height: 2rem; width: 70%'></div>
    <div class='ebajra-skeleton' aria-hidden='true' style='height: 1.5rem; width: 40%'></div>
  </div>
  <span class='ebajra-visually-hidden'>{{ 'accessibility.loading' | t }}</span>
</div>
```

### Class API

`.ebajra-skeleton` only. There are no `--ebajra-skeleton-w` / `-h` / `-radius`
knobs; set `width` and `height` directly, from the scale.

| Declaration              | Value                                      |
| ------------------------ | ------------------------------------------ |
| `min-height`             | `var(--ebajra-text-size-md)`               |
| `border-radius`          | `var(--ebajra-radius-input)`               |
| base tint / shimmer band | `--ebajra-text` at `--ebajra-alpha-border` |

### Accessibility contract

**Guaranteed**

- The shimmer is a looping animation, so it is **disabled** under
  `prefers-reduced-motion: reduce`, leaving a static tint. Looping motion is
  precisely what triggers vestibular symptoms, and zeroing the duration tokens is
  not enough for an `animation` — the stylesheet stops it explicitly.
- The tint and the travelling band both derive from `--ebajra-text` at a low
  alpha, so they stay visible on dark schemes rather than being a light grey on a
  dark surface.

**Your responsibility**

- **`aria-hidden="true"` on every skeleton.** Because this is a class and not a
  snippet, nothing adds it for you. A screen reader announcing six empty boxes is
  noise.
- **Announcing the loading state.** The skeleton is decoration, so _something_
  must say "loading". Put `aria-busy="true"` on the region being replaced, and
  render `{{ 'accessibility.loading' | t }}` inside a
  [VisuallyHidden](#visuallyhidden). That key exists.
- **Announcing completion.** Remove `aria-busy`, and move focus or announce the
  result in a live region. Content that swaps in silently is invisible to a
  screen-reader user, who is still sitting on "loading".
- Matching the real layout closely enough that the swap is not a jump.
- Not leaving skeletons in the DOM on failure. An error state must replace them.

### Common mistake

Shipping a skeleton with no `aria-busy` and no live region. Sighted users see a
clear loading state; screen-reader users get complete silence, then content that
may be behind them in the reading order. The skeleton is half the feature.

---

## Typography utilities

**Class primitives.** Three of them, and between them they carry the brand's
typographic signature. The rationale is `docs/ui-discipline.md` §5.

### Display

```liquid
<h1 class='ebajra-display--xl'>{{ section.settings.heading }}</h1>
<h2 class='ebajra-display--md'>{{ block.settings.heading }}</h2>
```

| Class                 | Size token            | Range       |
| --------------------- | --------------------- | ----------- |
| `.ebajra-display--sm` | `--ebajra-display-sm` | 24px → 34px |
| `.ebajra-display--md` | `--ebajra-display-md` | 30px → 48px |
| `.ebajra-display--lg` | `--ebajra-display-lg` | 38px → 66px |
| `.ebajra-display--xl` | `--ebajra-display-xl` | 46px → 92px |

All four share the heading font, `--ebajra-leading-tight`,
`--ebajra-tracking-display` (`-0.02em`), `margin: 0` and `text-wrap: balance`.

**These set size, not level.** Pick the heading tag from the page outline and the
class from the visual weight — the two are independent decisions, and conflating
them is how a document ends up with three `<h1>`s because the designer wanted
three big headings.

The sizes are `clamp()`, so one class replaces a breakpoint pair. They are the
only tokens in the system containing a viewport unit; do not add another.

### Eyebrow

```liquid
<p class='ebajra-eyebrow'>{{ new_arrivals_label }}</p>
<h2 class='ebajra-display--lg'>{{ section.settings.heading }}</h2>
```

`.ebajra-eyebrow` is the small uppercase label above a heading: SINCE 1905, NEW
ARRIVALS, EDITION OF 50. Body font, `--ebajra-text-size-xs`, bold,
`--ebajra-alpha-muted`, and `--ebajra-tracking-eyebrow` at `0.18em`.

**Write the source text in ordinary sentence case.** `text-transform` is a
visual transform; assistive technology reads what is in the DOM, and some screen
readers spell an all-caps source string out letter by letter. It is also the
translated string that has to make sense in every locale, not the rendering.

### Gold rule

```liquid
<hr class='ebajra-rule-gold'>
```

The brand hairline: `border-block-start: var(--ebajra-rule-gold)`. One token so
it is identical everywhere, and one of the few tokens that does **not** move with
the colour scheme — the gold is the same gold on a white section and on a dark
green one, which is what makes it read as a mark rather than as a border.

Spacing is deliberately not set. Inside a [Stack](#stack) or
[Prose](#prose) the surrounding rhythm already owns it.

This is gold used correctly: as a metal, not an ink. `#BA8843` is 3.14:1 on
white, which fails AA for body text and is entirely fine for a rule, an icon, a
fill or large display type. Read `docs/ui-discipline.md` §4 before reaching for
it as a text colour.

---

## Prose

**Class primitive.** `<div class="ebajra-prose">`. There is no snippet.

### Use it for

Long-form content whose markup you do **not** control: `page.content`,
`article.content`, `product.description`, rich-text metafields, rich-text section
settings.

### Do not use it for

- **UI text.** Labels, buttons, form hints and nav are not prose. Prose caps
  width and applies a vertical rhythm that will fight your layout.
- **A whole page or section wrapper.** The `max-width` will trap your grid at 68
  characters.
- **Markup you wrote.** If you control the markup, style it directly; Prose
  exists precisely because you cannot add classes to merchant HTML.

### Markup

```liquid
<div class='ebajra-prose rte'>{{ page.content }}</div>
```

Merchant content is rendered unescaped, as intended — this is merchant-authored
content from Shopify's own admin, not user input.

### Class API

`.ebajra-prose` only, plus descendant rules by element. There are no
`--ebajra-prose-measure` / `-rhythm` / `-leading` knobs; the values come straight
from `--ebajra-measure`, `--ebajra-space-*` and `--ebajra-leading-relaxed`.

| Selector                 | What it sets                                                                                                                                                                                              |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.ebajra-prose`          | `max-width: var(--ebajra-measure)` (68ch), body font, `--ebajra-alpha-default`, `--ebajra-leading-relaxed` (1.7). Steps to 16px at 750px.                                                                 |
| `> *`                    | `margin-block: 0` — the reset [Stack](#stack) does not have.                                                                                                                                              |
| `> * + *`                | `--ebajra-space-lg` rhythm, tightening after a heading and opening up before one.                                                                                                                         |
| `:is(h1…h6)`             | Heading font, `--ebajra-leading-tight`, `--ebajra-tracking-tight`. **Sizes are deliberately not set** — those come from the merchant's type scale, and overriding them here would take that control away. |
| `a`                      | `--ebajra-link`, underlined, thickening on hover.                                                                                                                                                         |
| `:is(ul, ol)`, `li + li` | Indent and list rhythm.                                                                                                                                                                                   |
| `blockquote`             | Leading rule plus `--ebajra-alpha-muted`.                                                                                                                                                                 |
| `:is(img, video)`        | `max-width: 100%`, `height: auto`, media radius.                                                                                                                                                          |
| `hr`                     | `border-block-start: var(--ebajra-border)`.                                                                                                                                                               |
| `:is(code, pre)`, `pre`  | Monospace; `pre` scrolls inside itself with `overflow-x: auto`.                                                                                                                                           |

There are **no** rules for `strong`, `em` or `table`. Bold and italic inherit
correctly from the browser's defaults, which is fine. A wide `<table>` in
merchant content is **not** handled — it will push the page sideways, and there
is no wrapper to catch it. If a store's merchants use tables, that is a rule to
add.

### Accessibility contract

**Guaranteed**

- Line length capped at ~68 characters. Past roughly 75 the eye loses the line
  return on the way back, which is a genuine readability failure and one of the
  most-ignored controls in typography.
- Line height `1.7` on body copy — above the 1.5 that WCAG 1.4.12 (Text Spacing)
  requires.
- Body text at `--ebajra-alpha-default` (9.7:1). Never lower.
- Links inside prose are **underlined**, not colour-only — WCAG 1.4.1 again, and
  it is the reason merchant links stay findable on any palette.
- `img` gets `max-width: 100%`, so merchant images cannot break the layout
  horizontally.
- Everything is `rem`- and `ch`-based, so it reflows correctly at 200% text zoom.

**Your responsibility**

- **Heading levels inside the content are the merchant's.** They may start at
  `<h1>` or skip levels. Prose styles them; it cannot reorder them. If it
  matters, guide the merchant in the section schema.
- **Alt text on merchant images** — also theirs. Prose cannot supply it.
- **Wide tables and long unbroken URLs.** Neither `overflow-wrap: anywhere` nor a
  table wrapper is applied here. Check a real page with real merchant content
  before assuming it is fine.
- Not applying Prose to your own UI, then fighting the measure with overrides.

### Common mistake

Applying `.ebajra-prose` to a section wrapper so "the text looks nice", then
discovering the product grid inside it is capped at 68 characters wide. Prose
applies to the text block, not to the layout around it.

---

## VisuallyHidden

**Class primitive.** `<span class="ebajra-visually-hidden">`. There is no
snippet.

### Use it for

Text that must exist for assistive technology but not on screen: the name of an
icon-only control, extra context for a repeated link, a loading announcement, a
table caption, a form legend the design omits.

### Do not use it for

- **Hiding content from everyone.** That is `display: none` or `hidden`.
- **Content sighted users also need.** If it matters, show it.
- **Bulk text.** A paragraph nobody can see is a paragraph nobody maintains, and
  it will drift out of sync with what is on screen.
- **A skip link.** A skip link must become _visible_ when focused. See below.

### Markup

```liquid
<a href='{{ article.url }}'>
  {{ 'blogs.article.read_more_title' | t: title: article.title }}
</a>
```

`blogs.article.read_more_title` is `"Read more: {{ title }}"` and interpolates
`title:`. There is no `blogs.article.read_more`. When the visible text must stay
short, put the context in the hidden span instead:

```liquid
<a href='{{ article.url }}'>
  {{ read_more_label }}
  <span class='ebajra-visually-hidden'>{{ article.title }}</span>
</a>
```

### Class API

`.ebajra-visually-hidden` only. The implementation is the clip-rect/1px
technique:

```css
position: absolute !important;
width: var(--ebajra-border-w);
height: var(--ebajra-border-w);
margin: calc(var(--ebajra-border-w) * -1);
padding: 0;
overflow: hidden;
clip: rect(0, 0, 0, 0);
clip-path: inset(50%);
border: 0;
white-space: nowrap;
```

The box is sized from `--ebajra-border-w` because that is the token whose value
is one pixel; a literal `1px` would be the only untokenised length in the file.
It must not collapse to zero — some screen readers drop a zero-area element from
the accessibility tree entirely.

Deliberately **not**:

- `display: none` / `visibility: hidden` — removes it from the accessibility tree
  entirely, which defeats the purpose.
- `text-indent: -9999px` — breaks in RTL locales, where it pushes the text into
  view on the right. This theme ships 30+ locales; some are RTL.
- `font-size: 0` — inherited by children and unreliable across engines.
- `opacity: 0` alone — the element still occupies layout space.

### Accessibility contract

**Guaranteed**

- Present in the DOM and in the accessibility tree. Announced by screen readers.
- Occupies no visual space and does not affect layout.
- Works in RTL locales.
- Does not create a horizontal scrollbar (the 1px box plus `overflow: hidden` is
  what prevents it; the `-9999px` technique does not).

**Your responsibility**

- **Translating the string**, and checking that the key resolves. `I18N-001` does
  not inspect attribute values and frequently will not flag a single-word hidden
  string either, and it never checks that a key exists.
- Keeping it in sync with visible content. Hidden text goes stale silently
  because nobody sees it.
- Placing it where the reading order makes sense — inside the link whose name it
  extends, not floating beside it.
- **Skip links need to become visible on focus.** Do not use this class alone for
  a skip link; one that stays hidden while focused strands sighted keyboard
  users. Use Dawn's `.skip-to-content-link`, or unhide the element under
  `:focus-visible`.
- Not stacking it with `aria-label` on the same element. Two names compete, and
  `aria-label` wins — silently discarding the visible text, which also breaks
  WCAG 2.5.3 (Label in Name) for voice-control users.

### Common mistake

Using `.ebajra-visually-hidden` on a heading to "keep the outline valid" while
hiding it visually — and then never updating it when the section's real content
changes. Hidden headings for structure are legitimate; hidden headings you forget
about are worse than none.

---

## Focusable

`.ebajra-focusable` is a utility, not a primitive: it applies
`var(--ebajra-focus-ring)` on `:focus-visible`.

### Use it for

An element that receives focus but is not one of our interactive primitives: a
custom disclosure, a `tabindex="-1"` region you move focus to after a route
change, a wrapper Dawn made focusable.

### Do not use it for

- Our primitives. Button, IconButton and Field already carry the class from the
  snippet, and the checkbox, radio and select rules ring on their own. Adding it
  doubles the shadow.
- Making something focusable. The class styles focus; `tabindex` creates it. And
  `tabindex` on a non-interactive element usually means the element should have
  been a button.

```liquid
<div id='cart-items' class='ebajra-focusable' tabindex='-1'>…</div>
```

**Guaranteed:** a two-layer ring — an inner ring in `--ebajra-surface` at
`--ebajra-focus-ring-offset`, an outer ring in `--ebajra-text` one
`--ebajra-focus-ring-w` further out — so the indicator is visible against both
light and dark backgrounds. It is `box-shadow` rather than `outline` because a
box-shadow follows `border-radius` in every engine, and it is `:focus-visible`
only, so mouse users do not see a ring on click.

Because forced-colours mode discards `box-shadow` entirely, which would leave no
indicator at all, `@media (forced-colors: active)` restores a real `outline`.
The colour is omitted from the shorthand so it resolves to `currentColor`, which
the forced palette then overrides — no colour is hardcoded.

**Your responsibility:** that the element deserves focus at all; that
`tabindex="-1"` (programmatic focus) is used rather than `tabindex="0"` unless
the element is genuinely a control; and that focus is moved deliberately, not
trapped.

---

## Motion

A **data-attribute primitive**: scroll-entrance reveals and smooth scrolling,
driven entirely from markup. There is no snippet, no class to apply, and **no
per-section JavaScript** — that is the point of the design. Add an attribute and
the element animates in.

The implementation is `assets/ebajra-motion.js` plus `assets/ebajra-motion.css`,
with an inline bootstrap in `layout/theme.liquid`. The rationale — why Motion One
and Lenis rather than Framer Motion, and how the watchdog works — is
`docs/ui-discipline.md` §11.

### Use it for

Section entrances: a heading and its copy arriving together, a product grid
sweeping in, a testimonial fading up. One reveal per meaningful group.

### Do not use it for

- **Content above the fold on first paint.** It is already on screen; animating
  it delays the thing the customer came for and inflates LCP.
- **Every element on the page.** Reveal the group, not each of its parts. A page
  where everything moves has nothing to emphasise.
- **Anything a customer needs to act on immediately** — the add-to-cart button,
  the price, an error message.
- **Layout.** A reveal is `opacity` and `transform` only. It never changes where
  something is.

### The attributes

| Attribute                     | Values                                    | Default | Applies to                                |
| ----------------------------- | ----------------------------------------- | ------- | ----------------------------------------- |
| `data-ebajra-reveal`          | `fade` `up` `down` `left` `right` `scale` | —       | The element to reveal                     |
| `data-ebajra-reveal-delay`    | seconds, e.g. `0.15`                      | `0`     | The same element                          |
| `data-ebajra-reveal-duration` | seconds, e.g. `0.8`                       | `0.7`   | The same element                          |
| `data-ebajra-reveal-once`     | `false` to re-animate on re-entry         | once    | The same element                          |
| `data-ebajra-stagger`         | seconds between children, e.g. `0.08`     | `0.08`  | A **container** of reveal targets         |
| `data-lenis-prevent`          | —                                         | —       | A subtree that must keep native scrolling |

`data-ebajra-revealed` is written by the script once an element has arrived. Do
not set it yourself; do use it as a styling hook if you need one.

Reveals fire slightly before the element is fully on screen
(`margin: 0px 0px -12% 0px`), because revealing exactly at the viewport edge
always looks late.

### All six directions

```liquid
{%- comment -%} Opacity only. The safest default, and the right one for text. {%- endcomment -%}
<div data-ebajra-reveal='fade'>…</div>

{%- comment -%} Rises into place. The workhorse for section entrances. {%- endcomment -%}
<div data-ebajra-reveal='up'>…</div>

{%- comment -%} Descends. Use sparingly — it reads as content pushing down. {%- endcomment -%}
<div data-ebajra-reveal='down'>…</div>

{%- comment -%} From the inline start. Mirrors automatically in RTL locales. {%- endcomment -%}
<div data-ebajra-reveal='left'>…</div>

{%- comment -%} From the inline end. Also mirrors. {%- endcomment -%}
<div data-ebajra-reveal='right'>…</div>

{%- comment -%} Settles up from 0.96. Good for a single hero image, poor for text. {%- endcomment -%}
<div data-ebajra-reveal='scale'>…</div>
```

Travel distance and scale come from `--ebajra-reveal-distance` and
`--ebajra-reveal-scale`, which the merchant's **Motion intensity** setting drives
(`1.2rem` / `2.4rem` / `4.8rem`). Do not hardcode a transform to get a longer
travel — that takes the control away and desynchronises the section from every
other one on the page.

### Timing one element

```liquid
<div data-ebajra-reveal='up' data-ebajra-reveal-delay='0.1' data-ebajra-reveal-duration='0.9'>…</div>
```

### Staggered containers

Put `data-ebajra-stagger` on the **parent** and `data-ebajra-reveal` on each
child. Each child's delay is its index in the container multiplied by the step,
so a grid of cards arrives as a sweep rather than a slab:

```liquid
<ul class='ebajra-grid' data-ebajra-stagger='0.08'>
  {%- for product in collection.products -%}
    <li data-ebajra-reveal='up'>
      {% render 'ebajra-card', title: product.title, href: product.url, image: product.featured_image %}
    </li>
  {%- endfor -%}
</ul>
```

The container itself does not need to be a reveal target. It usually should not
be — animating the parent and its children means the children move twice.

A heading, its supporting copy and its call to action, arriving in order:

```liquid
<div class='ebajra-stack' data-ebajra-stagger='0.12' style='--ebajra-stack-gap: var(--ebajra-space-xl)'>
  <p class='ebajra-eyebrow' data-ebajra-reveal='fade'>{{ eyebrow_label }}</p>
  <h2 data-ebajra-reveal='up'>{{ section.settings.heading }}</h2>
  <div class='ebajra-prose' data-ebajra-reveal='up'>{{ section.settings.text }}</div>
  <div data-ebajra-reveal='up'>
    {% render 'ebajra-button', label: shop_label, href: collection.url %}
  </div>
</div>
```

Keep the step small. At `0.08` a six-item row finishes in under half a second; at
`0.3` the last card arrives after the customer has already scrolled past it.

### Re-animating

```liquid
<div data-ebajra-reveal='fade' data-ebajra-reveal-once='false'>…</div>
```

The default is once. Re-animating is for a small decorative element the customer
will genuinely scroll back to; on body content it makes the page feel unstable,
because text the reader has already read disappears when they scroll up.

### Opting out of smooth scroll

Lenis drives the whole document, so any subtree with its own scroll container —
a modal body, an embedded map, a wide code block — needs to be excluded or its
wheel events are intercepted:

```liquid
<div class='modal__body' data-lenis-prevent>…</div>
```

### Accessibility contract

**Guaranteed**

- **Content cannot be orphaned.** Every hiding rule is scoped under
  `html.ebajra-motion`, a class only JavaScript adds, and a 2500 ms watchdog in
  `layout/theme.liquid` strips it if the motion script never reports ready. If
  the script 404s, is blocked, or throws, the page renders plain and fully
  visible. CSS alone can never hide content here.
- **`prefers-reduced-motion` is honoured in three independent places**: the class
  is never added at all, the stylesheet forces `opacity: 1` / `transform: none`
  with `!important` so it beats the library's inline styles, and the script
  neither starts Lenis nor animates. It watches the media query **live**, so a
  visitor who changes the OS setting mid-session is not stranded.
- Reveals survive Theme Editor edits (`shopify:section:load`) and Section
  Rendering API swaps (a `MutationObserver`). Without those, an element in a
  re-rendered section would stay at `opacity: 0` forever — which in the Theme
  Editor means the merchant watches their section vanish as they edit it.
- `left` and `right` mirror under `html[dir='rtl']`.
- In-page anchors still work with Lenis active, and **focus moves with the
  scroll**, so skip links do their job for the people who need them.
- `will-change` is dropped once an element has been revealed. Leaving it on pins
  a GPU layer per element; on a long collection page that is hundreds of layers
  and it degrades the scrolling this layer exists to smooth.
- Lenis is off on touch devices. Native momentum scrolling is
  hardware-accelerated, interruptible, and better.

**Your responsibility**

- **Never writing a bare `opacity: 0` on content.** If you add a hiding rule for
  an animation, scope it under `html.ebajra-motion` or you have re-introduced the
  exact bug the watchdog exists to prevent. Nothing in the audit will catch it.
- Not revealing above-the-fold content, and not revealing anything a customer
  needs to act on straight away.
- Choosing the group, not the part. One reveal on the stack beats six on its
  children — unless you are staggering, in which case stagger the container.
- `data-lenis-prevent` on any subtree with its own scroll container.
- Checking the page with JavaScript disabled. That is the one test that proves
  the failsafe.

### Common mistake

Putting `data-ebajra-reveal` on a container **and** on its children without a
stagger. The parent animates its own opacity while the children animate theirs
inside it, so the compositing multiplies and the group fades in twice — visibly
slower and slightly muddy, with no error and no obvious cause. Reveal the parent
_or_ the children; use `data-ebajra-stagger` on the parent when you want both.

---

## Composition

Primitives compose. The system is small on purpose — a product grid is Container
plus Grid plus Card plus Media plus Badge plus Button, not a `ProductGrid`
component.

```liquid
<section class='color-{{ section.settings.color_scheme }} gradient'>
  <div class='ebajra-container'>
    <div class='ebajra-stack' style='--ebajra-stack-gap: var(--ebajra-space-2xl)'>
      <h2 data-ebajra-reveal='up'>{{ section.settings.heading }}</h2>

      <ul class='ebajra-grid' data-ebajra-stagger='0.08' style='--ebajra-grid-min: 30rem'>
        {%- for product in collection.products -%}
          <li data-ebajra-reveal='up'>
            {% render 'ebajra-card',
              title: product.title,
              href: product.url,
              image: product.featured_image,
              image_alt: '',
              sizes: '(min-width: 990px) 25vw, 50vw',
              footer: card_footer,
              heading_level: 'h3',
              interactive: true
            %}
          </li>
        {%- endfor -%}
      </ul>
    </div>
  </div>
</section>
```

Three things to notice, because they are the whole argument of this system:

1. **There is not a single value in that markup.** No colour, no length, no
   breakpoint. Every visual decision resolves through a token to a Shopify
   setting or a measured scale.
2. **The colour scheme wrapper is on the outside**, and every primitive inside
   picks up that scheme automatically — because colour tokens are re-declared
   per scheme rather than frozen on `:root`
   (`docs/ui-discipline.md` §3). Move that section to a different scheme in the
   Theme Editor and everything inside follows, with no code change.
3. **The motion is two attributes**, and if the JavaScript never runs, the same
   markup renders as a perfectly ordinary product grid.

When you need something these do not cover, compose first. Build a new primitive
only when the same composition appears three times and the class API genuinely
cannot express it — and that is a contract change, so it goes through review.
