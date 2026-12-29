'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const BUNDLES = ['standalone.html', '单文件入口.html'];
const SCRIPT_SOURCES = ['theme-init.js', 'core.js', 'sample-data.js', 'app.js'];

function stripScripts(html) {
  return html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '').replace(/\s+/g, ' ').trim();
}

function extractBody(html) {
  const match = html.match(/<body>([\s\S]*?)<\/body>/);
  assert.ok(match, 'HTML must contain <body>...</body>');
  return match[1];
}

test('standalone.html 与 单文件入口.html 均存在且字节完全一致', () => {
  const contents = BUNDLES.map((file) => fs.readFileSync(path.join(ROOT, file), 'utf8'));
  assert.equal(contents[0], contents[1]);
});

test('单文件入口内联 CSS、HTML body 与全部 JS 均与源文件一致且零 FOUC、零外部资源依赖', () => {
  const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const expectedCss = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8').trim();
  const expectedBody = stripScripts(extractBody(indexHtml));

  for (const bundleName of BUNDLES) {
    const html = fs.readFileSync(path.join(ROOT, bundleName), 'utf8');

    // 1. CSS parity
    const styles = [...html.matchAll(/<style data-bundle="styles\.css">\s*([\s\S]*?)\s*<\/style>/g)];
    assert.equal(styles.length, 1, `${bundleName} should inline styles.css exactly once`);
    assert.equal(styles[0][1].trim(), expectedCss, `${bundleName} CSS mismatch`);

    // 2. HTML body parity (ignoring script tags)
    assert.equal(stripScripts(extractBody(html)), expectedBody, `${bundleName} HTML body mismatch`);

    // 3. JS parity & syntax validation for all 4 bundled scripts
    const scripts = [...html.matchAll(/<script data-bundle="([^"]+)">\s*([\s\S]*?)\s*<\/script>/g)];
    assert.equal(scripts.length, SCRIPT_SOURCES.length, `${bundleName} script count mismatch`);
    SCRIPT_SOURCES.forEach((source, index) => {
      assert.equal(scripts[index][1], source, `${bundleName} script order mismatch at ${index}`);
      const expectedJs = fs.readFileSync(path.join(ROOT, source), 'utf8').trim();
      assert.equal(scripts[index][2].trim(), expectedJs, `${bundleName} JS mismatch for ${source}`);
      assert.doesNotThrow(() => new vm.Script(scripts[index][2], { filename: source }));
    });

    // 4. Zero-FOUC ordering: theme-init.js appears before inline styles inside <head>
    const headMatch = html.match(/<head>([\s\S]*?)<\/head>/);
    assert.ok(headMatch, `${bundleName} missing <head>`);
    const head = headMatch[1];
    const themeIdx = head.indexOf('data-bundle="theme-init.js"');
    const styleIdx = head.indexOf('data-bundle="styles.css"');
    assert.ok(themeIdx !== -1 && styleIdx !== -1 && themeIdx < styleIdx, `${bundleName} theme-init.js must precede styles.css in <head>`);

    // 5. Zero external script/stylesheet/manifest requests in standalone bundle
    assert.doesNotMatch(html, /<script\b[^>]*\bsrc=/i, `${bundleName} must not have external <script src>`);
    assert.doesNotMatch(html, /<link\b[^>]*rel="stylesheet"/i, `${bundleName} must not have external stylesheet`);
    assert.doesNotMatch(html, /<link\b[^>]*rel="manifest"/i, `${bundleName} must not reference external manifest`);
  }
});
