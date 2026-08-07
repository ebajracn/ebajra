/**
 * eBajra — motion layer.
 *
 * Declarative scroll-reveal and smooth scrolling for a Liquid storefront.
 * Companion to assets/ebajra-motion.css. Depends on
 * assets/vendor-motion-lenis.min.js, which exposes `window.EbajraVendor`.
 *
 * ══════════════════════════════════════════════════════════════════════════
 * USAGE — markup only. No per-section JavaScript.
 * ══════════════════════════════════════════════════════════════════════════
 *
 *   <div data-ebajra-reveal="up">…</div>
 *   <div data-ebajra-reveal="left" data-ebajra-reveal-delay="0.1">…</div>
 *   <ul data-ebajra-stagger>            <!-- children reveal in sequence -->
 *     <li data-ebajra-reveal="up">…</li>
 *   </ul>
 *
 * Directions: fade | up | down | left | right | scale
 * Tuning attributes (all optional):
 *   data-ebajra-reveal-delay="0.15"     seconds before the animation starts
 *   data-ebajra-reveal-duration="0.8"   seconds
 *   data-ebajra-stagger="0.08"          seconds between children
 *   data-ebajra-reveal-once="false"     re-animate when scrolled away and back
 *
 * Opting out of smooth scroll for a subtree (modals, maps, code blocks):
 *   <div data-lenis-prevent>…</div>
 *
 * ══════════════════════════════════════════════════════════════════════════
 * FOUR THINGS THIS FILE GETS RIGHT THAT ARE EASY TO GET WRONG
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 1. CONTENT CANNOT BE ORPHANED. Elements are hidden only while
 *    `html.ebajra-motion` is set, and a watchdog in layout/theme.liquid strips
 *    that class if this script never initialises. A JS failure degrades to a
 *    plain, fully visible page. See ebajra-motion.css for the full rationale.
 *
 * 2. THE THEME EDITOR RE-RENDERS SECTIONS. Shopify fires
 *    `shopify:section:load` when a merchant edits a section, replacing its DOM
 *    wholesale. Without rebinding, every animated element in that section
 *    stays at opacity 0 and the merchant sees their section vanish as they
 *    edit it. We listen and re-scan.
 *
 * 3. SO DOES THE SECTION RENDERING API. Adding to cart, filtering a
 *    collection and paginating all swap server-rendered HTML into the page at
 *    runtime. Same failure, same fix: a MutationObserver catches nodes the
 *    section events do not cover.
 *
 * 4. REDUCED MOTION IS CHECKED LIVE. The OS setting can change while the page
 *    is open. We watch the media query and tear down rather than sampling once
 *    at load.
 */

(function () {
  'use strict';

  /* ─────────────────────────────────────────────────────────────────────
     Configuration. Durations are seconds (Motion's unit), not milliseconds.
     ───────────────────────────────────────────────────────────────────── */
  const DEFAULTS = {
    duration: 0.7,
    delay: 0,
    stagger: 0.08,
    /* Fire slightly before the element is fully on screen, so the motion has
       finished by the time the eye arrives. Revealing exactly at the viewport
       edge always looks late. */
    margin: '0px 0px -12% 0px',
    /* A gentle deceleration curve. No overshoot: bounce reads as playful, and
       this brand is not playful. */
    ease: [0.16, 1, 0.3, 1],
  };

  const LENIS_OPTIONS = {
    duration: 1.1,
    /* Exponential decay — the standard Lenis easing, tuned slightly slower for
       a heavier, more deliberate feel. */
    easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
    smoothWheel: true,
    wheelMultiplier: 1,
    /* Touch devices already have excellent native momentum scrolling that is
       hardware-accelerated and interruptible. Overriding it with rAF-driven
       JS makes mid-range phones feel WORSE, not better, and costs battery.
       Leave touch alone. */
    smoothTouch: false,
    syncTouch: false,
    autoRaf: false, // we drive the loop, so we can stop it cleanly
  };

  const html = document.documentElement;
  const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');

  let vendor = null;
  let lenis = null;
  let rafId = null;
  let observer = null;
  const bound = new WeakSet();

  const prefersReducedMotion = () => motionQuery.matches;

  /** Read a numeric data attribute, falling back to a default. */
  function num(el, attr, fallback) {
    const raw = el.getAttribute(attr);
    if (raw === null || raw === '') return fallback;
    const n = parseFloat(raw);
    return Number.isFinite(n) ? n : fallback;
  }

  /* ─────────────────────────────────────────────────────────────────────
     Reveal
     ───────────────────────────────────────────────────────────────────── */

  /** The final, at-rest state. Identical for every direction. */
  const REST = { opacity: 1, transform: 'none' };

  /**
   * Bind one element's reveal.
   *
   * `inView` returns a cleanup function and, when the callback itself returns
   * a function, calls that on exit — which is how a re-animating (once=false)
   * element resets.
   */
  function bindReveal(el) {
    if (bound.has(el)) return;
    bound.add(el);

    const duration = num(el, 'data-ebajra-reveal-duration', DEFAULTS.duration);
    const delay = num(el, 'data-ebajra-reveal-delay', DEFAULTS.delay);
    const once = el.getAttribute('data-ebajra-reveal-once') !== 'false';

    /* A staggered parent adds an index-proportional delay to each child, so a
       grid of cards arrives as a sweep rather than a slab. */
    const stagger = el.closest('[data-ebajra-stagger]');
    let staggerDelay = 0;
    if (stagger) {
      const step = num(stagger, 'data-ebajra-stagger', DEFAULTS.stagger);
      const siblings = Array.from(stagger.querySelectorAll('[data-ebajra-reveal]'));
      staggerDelay = Math.max(0, siblings.indexOf(el)) * step;
    }

    vendor.inView(
      el,
      () => {
        vendor.animate(el, REST, {
          duration,
          delay: delay + staggerDelay,
          ease: DEFAULTS.ease,
        });
        el.setAttribute('data-ebajra-revealed', '');

        if (once) return undefined;

        /* Re-arm on exit. Returning to the CSS-declared start state means
           removing the inline styles Motion wrote, not writing new ones —
           otherwise the two fight and the element drifts. */
        return () => {
          el.removeAttribute('data-ebajra-revealed');
          el.style.opacity = '';
          el.style.transform = '';
        };
      },
      { margin: DEFAULTS.margin, amount: 'some' },
    );
  }

  /** Scan a root for unbound reveal targets. Safe to call repeatedly. */
  function scan(root) {
    if (!vendor || prefersReducedMotion()) return;
    const scope = root && root.nodeType === 1 ? root : document;

    if (scope.matches?.('[data-ebajra-reveal]')) bindReveal(scope);
    scope.querySelectorAll?.('[data-ebajra-reveal]').forEach(bindReveal);
  }

  /* ─────────────────────────────────────────────────────────────────────
     Smooth scroll
     ───────────────────────────────────────────────────────────────────── */

  function startLenis() {
    if (lenis || prefersReducedMotion()) return;
    /* Coarse pointer = touch. See LENIS_OPTIONS.smoothTouch. */
    if (window.matchMedia('(pointer: coarse)').matches) return;

    lenis = new vendor.Lenis(LENIS_OPTIONS);

    const raf = (time) => {
      lenis.raf(time);
      rafId = requestAnimationFrame(raf);
    };
    rafId = requestAnimationFrame(raf);

    /* In-page anchors must still work. Lenis owns scroll position now, so the
       browser's native jump would be overridden and the click would appear to
       do nothing. */
    document.addEventListener('click', onAnchorClick, { capture: true });
  }

  function onAnchorClick(event) {
    if (!lenis) return;
    const link = event.target.closest?.('a[href^="#"]');
    if (!link) return;

    const id = link.getAttribute('href');
    if (!id || id === '#') return;

    const target = document.getElementById(decodeURIComponent(id.slice(1)));
    if (!target) return;

    event.preventDefault();
    lenis.scrollTo(target, { offset: 0, duration: 1.2 });

    /* Scrolling an element into view is not the same as focusing it. Without
       this, a keyboard user activating a skip-link watches the page move while
       their focus stays behind — the link does nothing for the people who need
       it most. tabindex=-1 makes a non-interactive target focusable. */
    if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
    target.focus({ preventScroll: true });
  }

  function stopLenis() {
    if (rafId !== null) cancelAnimationFrame(rafId);
    rafId = null;
    document.removeEventListener('click', onAnchorClick, { capture: true });
    if (lenis) {
      lenis.destroy();
      lenis = null;
    }
  }

  /* ─────────────────────────────────────────────────────────────────────
     Reduced-motion teardown
     ───────────────────────────────────────────────────────────────────── */

  function applyReducedMotion() {
    stopLenis();
    /* Force every target to its final state. The CSS media query also covers
       this, but an element mid-animation carries inline styles that would win,
       so clear those too. */
    document.querySelectorAll('[data-ebajra-reveal]').forEach((el) => {
      el.style.opacity = '';
      el.style.transform = '';
      el.setAttribute('data-ebajra-revealed', '');
    });
  }

  /* ─────────────────────────────────────────────────────────────────────
     Boot
     ───────────────────────────────────────────────────────────────────── */

  function init() {
    vendor = window.EbajraVendor;

    /* No vendor bundle → no motion. Release the page rather than leaving every
       animated element invisible. */
    if (!vendor || typeof vendor.inView !== 'function') {
      html.classList.remove('ebajra-motion');
      return;
    }

    /* Tell the watchdog in layout/theme.liquid that we made it. */
    window.__ebajraMotionReady = true;

    if (prefersReducedMotion()) {
      applyReducedMotion();
    } else {
      scan(document);
      startLenis();
    }

    /* The OS setting can change while the page is open. */
    const onMotionPreferenceChange = () => {
      if (prefersReducedMotion()) applyReducedMotion();
      else {
        scan(document);
        startLenis();
      }
    };
    if (typeof motionQuery.addEventListener === 'function') {
      motionQuery.addEventListener('change', onMotionPreferenceChange);
    } else {
      motionQuery.addListener(onMotionPreferenceChange); // Safari < 14
    }

    /* Theme Editor section lifecycle. */
    document.addEventListener('shopify:section:load', (e) => scan(e.target));
    document.addEventListener('shopify:section:reorder', () => scan(document));
    document.addEventListener('shopify:block:select', (e) => scan(e.target));

    /* Section Rendering API swaps — cart drawer, facets, pagination, quick add.
       These do not fire shopify:section:* events on the storefront. */
    observer = new MutationObserver((records) => {
      if (prefersReducedMotion()) return;
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node.nodeType === 1) scan(node);
        }
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });

    /* Lenis must be told when content height changes or it clamps scrolling to
       a stale document height — the classic "cannot scroll to the footer after
       loading more products" bug. */
    if ('ResizeObserver' in window) {
      new ResizeObserver(() => lenis?.resize()).observe(document.body);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
