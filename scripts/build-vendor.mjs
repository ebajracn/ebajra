#!/usr/bin/env node
/**
 * Builds assets/vendor-motion-lenis.min.js from scripts/vendor-entry.js.
 *
 * WHY THIS EXISTS
 * ---------------
 * A Shopify theme has no bundler. Assets are flat files on Shopify's CDN, and
 * a third-party library must therefore be VENDORED into assets/ — never loaded
 * from unpkg/jsdelivr/cdnjs. That is not a style preference:
 *   · a third-party CDN is an uncontrolled runtime dependency on the critical
 *     path of a checkout flow, and
 *   · `npm run follow:audit` (rule SHOPIFY-001) fails the build on any
 *     non-Shopify host, by design.
 *
 * THE OUTPUT IS COMMITTED TO GIT.
 * `shopify theme push` uploads the contents of assets/ — it does not run npm.
 * If the bundle is not committed, the deployed theme has no animation layer.
 * Re-run this script and commit the result whenever motion or lenis is bumped.
 *
 * Usage:  npm run build:vendor
 *         npm run build:vendor -- --check    (CI: fail if the bundle is stale)
 */

import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENTRY = path.join(ROOT, 'scripts/vendor-entry.js');
const OUT = path.join(ROOT, 'assets/vendor-motion-lenis.min.js');
const CHECK = process.argv.includes('--check');

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const versions = {
  motion: pkg.devDependencies.motion,
  lenis: pkg.devDependencies.lenis,
};

const banner = `/* eBajra vendor bundle — motion ${versions.motion}, lenis ${versions.lenis}
 * GENERATED FILE. Do not edit by hand.
 * Rebuild: npm run build:vendor   (source: scripts/vendor-entry.js)
 * Exposes: window.EbajraVendor = { animate, inView, scroll, stagger, Lenis }
 */`;

const result = await build({
  entryPoints: [ENTRY],
  bundle: true,
  minify: true,
  format: 'iife',
  /* Storefront traffic is overwhelmingly evergreen. Targeting these keeps the
     bundle small — no legacy transpilation for browsers that cannot run the
     Web Animations API this library depends on anyway. */
  target: ['es2020', 'chrome91', 'firefox90', 'safari15', 'edge91'],
  banner: { js: banner },
  legalComments: 'none',
  write: false,
  metafile: true,
});

const output = result.outputFiles[0].text;
const bytes = Buffer.byteLength(output, 'utf8');

if (CHECK) {
  const existing = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
  if (existing !== output) {
    process.stderr.write(
      '\x1b[31m✖ assets/vendor-motion-lenis.min.js is stale.\x1b[0m\n' +
        '  Run `npm run build:vendor` and commit the result.\n' +
        '  (The deployed theme serves the committed file — `shopify theme push` does not run npm.)\n',
    );
    process.exit(1);
  }
  process.stdout.write('\x1b[32m✔ vendor bundle up to date\x1b[0m\n');
  process.exit(0);
}

fs.writeFileSync(OUT, output);

/* Report what we saved, so the cost of adding an import stays visible. */
const fullUmd = path.join(ROOT, 'node_modules/motion/dist/motion.js');
const umdBytes = fs.existsSync(fullUmd) ? fs.statSync(fullUmd).size : 0;
const lenisBytes = fs.statSync(path.join(ROOT, 'node_modules/lenis/dist/lenis.min.js')).size;
const naive = umdBytes + lenisBytes;

process.stdout.write(
  `\x1b[32m✔\x1b[0m assets/vendor-motion-lenis.min.js  ` +
    `\x1b[1m${(bytes / 1024).toFixed(1)} KB\x1b[0m\n` +
    `\x1b[2m  vs ${(naive / 1024).toFixed(1)} KB shipping both prebuilt bundles ` +
    `(${(100 - (bytes / naive) * 100).toFixed(0)}% smaller)\n` +
    `  motion ${versions.motion} · lenis ${versions.lenis}\x1b[0m\n`,
);
