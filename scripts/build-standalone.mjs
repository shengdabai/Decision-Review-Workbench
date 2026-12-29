#!/usr/bin/env node
'use strict';

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const OUTPUT_FILES = ['standalone.html', '单文件入口.html'];
const ASSET_FILES = ['index.html', 'styles.css', 'theme-init.js', 'core.js', 'sample-data.js', 'app.js'];

function readSource(name) {
  return fs.readFileSync(path.join(ROOT, name), 'utf8').replace(/\r\n/g, '\n');
}

function replaceOnce(html, target, replacement, label) {
  const index = html.indexOf(target);
  if (index === -1) {
    throw new Error(`Expected marker not found in index.html for ${label}: ${target}`);
  }
  if (html.indexOf(target, index + target.length) !== -1) {
    throw new Error(`Duplicate marker found in index.html for ${label}: ${target}`);
  }
  return html.slice(0, index) + replacement + html.slice(index + target.length);
}

export function buildStandaloneHtml() {
  const indexHtml = readSource('index.html');
  const css = readSource('styles.css').trim();
  const themeInit = readSource('theme-init.js').trim();
  const coreJs = readSource('core.js').trim();
  const sampleJs = readSource('sample-data.js').trim();
  const appJs = readSource('app.js').trim();

  let out = indexHtml;
  // Remove external manifest link so single-file offline usage via file:// has zero missing-file requests.
  out = out.replace(/^[ \t]*<link rel="manifest" href="manifest\.webmanifest">\n/m, '');

  // Inline render-blocking theme-init.js BEFORE styles.css (zero FOUC).
  out = replaceOnce(
    out,
    '  <script src="theme-init.js"></script>',
    `  <script data-bundle="theme-init.js">\n${themeInit}\n  </script>`,
    'theme-init.js'
  );
  out = replaceOnce(
    out,
    '  <link rel="stylesheet" href="styles.css">',
    `  <style data-bundle="styles.css">\n${css}\n  </style>`,
    'styles.css'
  );
  out = replaceOnce(
    out,
    '  <script src="core.js"></script>',
    `  <script data-bundle="core.js">\n${coreJs}\n  </script>`,
    'core.js'
  );
  out = replaceOnce(
    out,
    '  <script src="sample-data.js"></script>',
    `  <script data-bundle="sample-data.js">\n${sampleJs}\n  </script>`,
    'sample-data.js'
  );
  out = replaceOnce(
    out,
    '  <script src="app.js"></script>',
    `  <script data-bundle="app.js">\n${appJs}\n  </script>`,
    'app.js'
  );

  return out.endsWith('\n') ? out : `${out}\n`;
}

function main() {
  const checkOnly = process.argv.includes('--check');
  for (const asset of ASSET_FILES) {
    const full = path.join(ROOT, asset);
    if (!fs.existsSync(full)) {
      console.error(`Missing required source file: ${asset}`);
      process.exit(1);
    }
  }

  const expected = buildStandaloneHtml();

  if (checkOnly) {
    const mismatches = [];
    for (const filename of OUTPUT_FILES) {
      const target = path.join(ROOT, filename);
      if (!fs.existsSync(target)) {
        mismatches.push(`${filename} (missing)`);
        continue;
      }
      const actual = fs.readFileSync(target, 'utf8').replace(/\r\n/g, '\n');
      if (actual !== expected) {
        mismatches.push(`${filename} (out of sync with source files)`);
      }
    }
    if (mismatches.length > 0) {
      console.error(`Standalone bundle check FAILED:\n- ${mismatches.join('\n- ')}\nRun: node scripts/build-standalone.mjs`);
      process.exit(1);
    }
    console.log(`Standalone bundle check PASS (${OUTPUT_FILES.join(', ')})`);
    return;
  }

  for (const filename of OUTPUT_FILES) {
    fs.writeFileSync(path.join(ROOT, filename), expected, 'utf8');
  }
  console.log(`Built ${OUTPUT_FILES.join(', ')} (${Buffer.byteLength(expected, 'utf8')} bytes each)`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main();
}
