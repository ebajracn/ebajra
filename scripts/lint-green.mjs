#!/usr/bin/env node
/**
 * lint:green — the formatting + Liquid-correctness gate.
 *
 * ── What "green" means here, and why it is not simply "zero findings" ──
 *
 * This repo is a fork of Shopify's Dawn theme, and we intend to keep pulling
 * upstream changes (`git pull upstream main`). Stock Dawn ships with a
 * handful of Theme Check warnings — unused assigns, a non-camelCase variable,
 * an orphaned snippet. We deliberately do NOT fix them: every upstream file we
 * touch for cosmetic reasons is a merge conflict we inherit forever, paid on
 * every future upgrade, in exchange for nothing.
 *
 * But "just allow warnings" is how a codebase rots. So the gate is scoped
 * rather than loosened:
 *
 *   ERRORS         → always fail, anywhere. An error means Liquid that can
 *                    break the storefront.
 *   OUR warnings   → always fail. Zero tolerance for eBajra-authored files.
 *   Upstream warns → reported, and RATCHETED: the count may go down but never
 *                    up. If a pull adds new upstream warnings the gate fails
 *                    and someone has to look and consciously re-baseline.
 *
 * This mirrors the two-tier scoping in follow:audit, for the same reason:
 * a report you cannot act on is a report you learn to ignore.
 *
 * Checks:
 *   1. Prettier    — formatting of every file we own.
 *   2. Theme Check — Shopify's official Liquid linter.
 *
 * Architecture-conformance rules (Shopify-only backend, tokens, a11y) live in
 * `follow:audit`. Run both with `npm run verify`.
 *
 * Exit 0 = green.
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASELINE_PATH = path.join(ROOT, '.theme-check-baseline.json');
const REBASELINE = process.argv.includes('--update-baseline');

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

/** A file is "ours" if it is eBajra-authored. Those are held to zero warnings. */
const isOurs = (relPath) =>
  path.basename(relPath).startsWith('ebajra-') || relPath.startsWith('scripts/') || relPath.startsWith('tests/');

/**
 * Resolve a dependency's CLI entry point to a real .js file.
 *
 * The obvious approach is `spawn('npx', [...], { shell: true })`, because on
 * Windows `npx` is a .cmd shim that cannot be spawned without a shell. But
 * `shell: true` with an argument ARRAY concatenates the arguments into a
 * command line without escaping them, which Node now emits a DEP0190
 * deprecation warning for — a warning printed on every single run of the gate.
 *
 * That matters more than it looks. This script's whole argument is that
 * warnings you learn to scroll past are how a codebase rots; a linter that
 * prints a deprecation notice every time it succeeds is teaching exactly that
 * habit. So we skip the shim entirely and run the package's own entry point
 * with the Node binary already executing this file: no shell, no escaping
 * question, no warning, and one less process per check.
 */
function resolveBin(pkg, entry) {
  return path.join(ROOT, 'node_modules', pkg, entry);
}

const BIN = {
  prettier: resolveBin('prettier', 'bin/prettier.cjs'),
  shopify: resolveBin('@shopify/cli', 'bin/run.js'),
};

/** Run a Node CLI and capture stdout. */
function capture(binPath, args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [binPath, ...args], {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', (err) => resolve({ code: 127, stdout, stderr: err.message }));
    child.on('close', (code) => resolve({ code: code ?? 1, stdout, stderr }));
  });
}

/** Run a Node CLI, streaming output straight through. */
function stream(binPath, args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [binPath, ...args], {
      cwd: ROOT,
      stdio: 'inherit',
    });
    child.on('error', () => resolve(127));
    child.on('close', (code) => resolve(code ?? 1));
  });
}

/* Fail with a useful message rather than a confusing spawn error. */
for (const [name, binPath] of Object.entries(BIN)) {
  if (!fs.existsSync(binPath)) {
    w(
      `${C.red}✖ ${name} not found at ${path.relative(ROOT, binPath)}.${C.reset}\n` +
        `${C.dim}  Run \`npm install\`.${C.reset}\n`,
    );
    process.exit(1);
  }
}

w(`${C.bold}lint:green${C.reset} ${C.dim}— formatting + Liquid correctness${C.reset}\n`);
w(`${C.dim}${'─'.repeat(72)}${C.reset}\n`);

const failures = [];

/* ─── 1. Prettier ──────────────────────────────────────────────────── */
w(`\n${C.cyan}${C.bold}▸ Prettier — formatting${C.reset}\n\n`);
const prettierCode = await stream(BIN.prettier, ['--check', '**/*.{liquid,css,js,mjs,ts,json,md}']);
if (prettierCode !== 0) {
  failures.push('Prettier');
  w(`\n${C.red}  ✖ Formatting issues.${C.reset} ${C.dim}Run \`npm run lint:fix\`.${C.reset}\n`);
} else {
  w(`\n${C.green}  ✔ Formatting clean${C.reset}\n`);
}

/* ─── 2. Theme Check ───────────────────────────────────────────────── */
w(`\n${C.cyan}${C.bold}▸ Theme Check — Liquid correctness${C.reset}\n`);

const { stdout, code: tcCode } = await capture(BIN.shopify, ['theme', 'check', '--output', 'json']);

/** Theme Check prints JSON on stdout; tolerate leading CLI chatter. */
let results = null;
const jsonStart = stdout.indexOf('[');
if (jsonStart !== -1) {
  try {
    results = JSON.parse(stdout.slice(jsonStart));
  } catch {
    /* fall through */
  }
}

if (!results) {
  failures.push('Theme Check');
  w(`\n${C.red}  ✖ Could not parse Theme Check output (exit ${tcCode}).${C.reset}\n`);
  w(`${C.dim}${stdout.slice(0, 800)}${C.reset}\n`);
} else {
  const errors = [];
  const ourWarnings = [];
  const upstreamWarnings = [];

  for (const fileResult of results) {
    const rel = path.relative(ROOT, fileResult.path).split(path.sep).join('/');
    for (const off of fileResult.offenses ?? []) {
      const entry = { file: rel, line: (off.start_row ?? 0) + 1, check: off.check, message: off.message };
      if (off.severity === 'error') errors.push(entry);
      else if (off.severity === 'warning') (isOurs(rel) ? ourWarnings : upstreamWarnings).push(entry);
    }
  }

  const show = (list, color, glyph, title) => {
    if (list.length === 0) return;
    w(`\n${color}${glyph} ${title} (${list.length})${C.reset}\n`);
    for (const e of list.slice(0, 20)) {
      w(`  ${C.cyan}${e.file}:${e.line}${C.reset} ${C.dim}[${e.check}]${C.reset}\n    ${e.message}\n`);
    }
    if (list.length > 20) w(`  ${C.dim}… and ${list.length - 20} more${C.reset}\n`);
  };

  show(errors, C.red, '✖', 'Errors — block the build');
  show(ourWarnings, C.red, '✖', 'Warnings in eBajra-authored files — zero tolerance');

  /* Upstream ratchet. */
  let baseline = { upstreamWarnings: null };
  if (fs.existsSync(BASELINE_PATH)) {
    try {
      baseline = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));
    } catch {
      /* treat as absent */
    }
  }

  if (REBASELINE || baseline.upstreamWarnings === null) {
    fs.writeFileSync(
      BASELINE_PATH,
      JSON.stringify(
        {
          _comment:
            'Count of Theme Check warnings in UPSTREAM Dawn files. We do not fix these — ' +
            'patching upstream files for cosmetic reasons creates permanent merge conflicts. ' +
            'This number may go DOWN but never UP. If a pull raises it, look at the new ' +
            'warnings, then re-baseline deliberately with `node scripts/lint-green.mjs --update-baseline`.',
          upstreamWarnings: upstreamWarnings.length,
          checks: [...new Set(upstreamWarnings.map((e) => e.check))].sort(),
        },
        null,
        2,
      ) + '\n',
    );
    w(`\n${C.mag}  ⟳ Upstream warning baseline set to ${upstreamWarnings.length}.${C.reset}\n`);
  } else if (upstreamWarnings.length > baseline.upstreamWarnings) {
    failures.push('Theme Check (upstream ratchet)');
    w(
      `\n${C.red}✖ Upstream warnings rose: ${baseline.upstreamWarnings} → ${upstreamWarnings.length}${C.reset}\n` +
        `${C.dim}  New warnings appeared in upstream Dawn files. Review them, then either fix\n` +
        `  the cause or re-baseline with \`node scripts/lint-green.mjs --update-baseline\`.${C.reset}\n`,
    );
    show(upstreamWarnings, C.yellow, '⚠', 'Upstream warnings');
  } else {
    const delta = baseline.upstreamWarnings - upstreamWarnings.length;
    w(
      `\n${C.dim}  ℹ ${upstreamWarnings.length} upstream Dawn warning(s), baseline ${baseline.upstreamWarnings}` +
        `${delta > 0 ? ` (${delta} fewer — nice)` : ''}. Not blocking; not ours to fix.${C.reset}\n`,
    );
  }

  if (errors.length > 0 || ourWarnings.length > 0) {
    failures.push('Theme Check');
  } else {
    w(`\n${C.green}  ✔ Liquid clean (0 errors, 0 warnings in our files)${C.reset}\n`);
  }
}

/* ─── Verdict ──────────────────────────────────────────────────────── */
w(`\n${C.dim}${'─'.repeat(72)}${C.reset}\n`);

if (failures.length > 0) {
  w(`${C.red}${C.bold}✖ NOT GREEN${C.reset} — failed: ${[...new Set(failures)].join(', ')}\n\n`);
  process.exit(1);
}

w(`${C.green}${C.bold}✔ GREEN${C.reset} — formatting clean, Liquid clean.\n\n`);
process.exit(0);
