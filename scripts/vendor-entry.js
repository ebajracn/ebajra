/**
 * Vendor bundle entry point.
 *
 * Shopify themes have no module bundler and no import maps — every asset is a
 * flat file served from Shopify's CDN. Motion and Lenis both ship as ESM with
 * deep relative imports, so neither can be dropped into assets/ as-is.
 *
 * Rather than ship Motion's full 139 KB UMD build, this entry imports ONLY the
 * functions we actually use and lets esbuild tree-shake the rest. See
 * scripts/build-vendor.mjs.
 *
 * If you need another Motion export, add it here and re-run `npm run
 * build:vendor`. Do NOT reach for the full UMD build — on a storefront,
 * payload is a conversion metric, and on a luxury storefront speed IS part of
 * the product.
 *
 * The output attaches a single global, `window.EbajraVendor`, because a plain
 * `<script defer>` is the simplest thing that works in Liquid and needs no
 * module/CORS handling.
 */

import { animate, inView, scroll, stagger } from 'motion';
import Lenis from 'lenis';

globalThis.EbajraVendor = { animate, inView, scroll, stagger, Lenis };
