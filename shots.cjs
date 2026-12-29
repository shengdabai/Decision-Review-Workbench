'use strict';
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

async function launch() {
  const executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH || undefined;
  return chromium.launch(executablePath ? { headless: true, executablePath } : { headless: true });
}

function clearAppStorage(page) {
  return page.evaluate(() => {
    [
      'decisionReviewWorkbench.v2',
      'decisionReviewWorkbench.theme',
      'decisionReviewWorkbench.timeZone',
      'decision-lab-20261026-v1'
    ].forEach((k) => localStorage.removeItem(k));
    [
      'decisionReviewWorkbench.sim.v2',
      'decisionReviewWorkbench.draft.v2'
    ].forEach((k) => sessionStorage.removeItem(k));
  });
}

(async () => {
  const browser = await launch();
  const targetFile = process.argv[2] || 'index.html';
  const baseUrl = pathToFileURL(path.join(__dirname, targetFile)).href;
  const simUrl = `${baseUrl}?today=2026-10-29`;
  const screenshotsDir = path.join(__dirname, 'screenshots');
  fs.mkdirSync(screenshotsDir, { recursive: true });

  const errors = [];
  const externalRequests = [];
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, timezoneId: 'UTC' });
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date('2026-10-29T12:00:00.000Z'));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('request', (req) => {
    const url = req.url();
    if (/^https?:\/\//i.test(url)) externalRequests.push(url);
  });

  // 1. Clean empty state (desktop 1440 light)
  await page.goto(baseUrl);
  await clearAppStorage(page);
  await page.reload();
  await page.getByRole('button', { name: '浅色' }).click();
  assert.equal(await page.locator('#totalMetric').innerText(), '0');
  assert.equal(await page.locator('#quarantinePanel').isHidden(), true);
  assert.equal(await page.locator('#calibrationContent').isHidden(), true);
  assert.equal(await page.locator('#paginationBar').isHidden(), true);
  assert.equal(await page.locator('#emptyStateActions').isHidden(), true);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  await page.screenshot({ path: path.join(screenshotsDir, '01-空状态-桌面.png'), fullPage: true });

  // 2. Load sample data + collapsible version history
  await page.getByRole('button', { name: '载入合成示例' }).click();
  assert.equal(await page.locator('#sampleBadge').isVisible(), true);
  assert.equal(await page.locator('.decision-card').count(), 2);
  await page.locator('.decision-card .version-history summary').first().click();
  await page.screenshot({ path: path.join(screenshotsDir, '02-合成示例-桌面.png'), fullPage: true });

  // 3. Add real user decisions & resolve to showcase calibration dashboard (zero error banners in screenshots!)
  await page.locator('#title').fill('真实记录：验收来源隔离与校准仪表盘');
  await page.locator('#question').fill('新增真实记录并完成复查后，校准仪表盘是否仅统计用户真实记录？');
  await page.locator('#probability').fill('80');
  await page.locator('#dueDate').fill('2026-10-29');
  await page.locator('#reasons').fill('已编写核心校验与自动化浏览器测试，覆盖率完整。');
  await page.locator('#evidence').fill('34 项核心逻辑测试全部通过。');
  await page.getByRole('button', { name: '保存事前预测' }).click();
  assert.equal(await page.locator('.decision-card').count(), 3);
  assert.equal(await page.locator('#sampleBadge').isVisible(), true);

  // Add second real user decision for richer calibration dashboard
  await page.locator('#title').fill('真实记录：窄屏无溢出压测');
  await page.locator('#question').fill('320px 手机视口下是否会出现横向滚动条？');
  await page.locator('#probability').fill('20');
  await page.locator('#dueDate').fill('2026-10-29');
  await page.locator('#reasons').fill('网格使用 min(100%, ...) 且长标题启用 overflow-wrap: anywhere。');
  await page.getByRole('button', { name: '保存事前预测' }).click();

  // Resolve synthetic sample -> must NOT enter real calibration
  const openSampleCard = page.locator('.decision-card').filter({ hasText: '两周内完成三次真实访谈' });
  await openSampleCard.getByRole('button', { name: '追加实际结果' }).click();

  // Verify ALL <label> elements on page have valid `for` binding to existing controls
  const unboundLabels = await page.evaluate(() => {
    const labels = [...document.querySelectorAll('label')];
    return labels.filter((l) => !l.htmlFor || !document.getElementById(l.htmlFor)).map((l) => l.textContent.trim());
  });
  assert.deepEqual(unboundLabels, [], `Unbound labels found: ${unboundLabels.join(', ')}`);

  await openSampleCard.locator('[name=outcome]').selectOption('0');
  await openSampleCard.locator('[name=summary]').fill('合成示例在浏览器测试中记录为未发生。');
  await openSampleCard.locator('[name=bias]').selectOption('执行偏差');
  await openSampleCard.getByRole('button', { name: '保存实际结果' }).click();
  assert.equal(await page.locator('#brierMetric').innerText(), '—');
  assert.equal(await page.locator('#calibrationEmpty').isVisible(), true);

  // Resolve real user cards (verify exact field focus on invalid summary first, then save cleanly)
  const realCard1 = page.locator('.decision-card').filter({ hasText: '验收来源隔离与校准仪表盘' });
  await realCard1.getByRole('button', { name: '追加实际结果' }).click();
  await realCard1.locator('[name=outcome]').selectOption('1');
  await realCard1.getByRole('button', { name: '保存实际结果' }).click();
  assert.equal(await realCard1.locator('[name=summary]').getAttribute('aria-invalid'), 'true');
  assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.name), 'summary');
  await realCard1.locator('[name=summary]').fill('校准仪表盘正确排除了合成示例。');
  await realCard1.locator('[name=bias]').selectOption('未判断');
  await realCard1.getByRole('button', { name: '保存实际结果' }).click();

  const realCard2 = page.locator('.decision-card').filter({ hasText: '窄屏无溢出压测' });
  await realCard2.getByRole('button', { name: '追加实际结果' }).click();
  await realCard2.locator('[name=outcome]').selectOption('0');
  await realCard2.locator('[name=summary]').fill('320px 视口下未出现横向溢出。');
  await realCard2.locator('[name=bias]').selectOption('信息遗漏');
  await realCard2.getByRole('button', { name: '保存实际结果' }).click();

  assert.equal(await page.locator('#brierMetric').innerText(), '0.040');
  assert.equal(await page.locator('#calibrationContent').isVisible(), true);
  assert.equal(await page.locator('#draftBadge').isHidden(), true);
  assert.equal(await page.locator('#exportJson').isEnabled(), true);
  assert.equal(await page.locator('#paginationBar').isHidden(), true);

  // Capture clean Tablet (768), Mobile (390), Dark Mode (1440), and Narrow Mobile (320) screenshots
  await page.setViewportSize({ width: 768, height: 900 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  await page.screenshot({ path: path.join(screenshotsDir, '03-复查结果-平板.png'), fullPage: true });

  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  await page.screenshot({ path: path.join(screenshotsDir, '04-复查结果-手机.png'), fullPage: true });

  await page.setViewportSize({ width: 320, height: 568 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  await page.screenshot({ path: path.join(screenshotsDir, '06-窄屏320-手机.png'), fullPage: true });

  // 4. True Dark Mode + Zero-FOUC Verification
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole('button', { name: '深色' }).click();
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'dark');
  const darkSecondaryBg = await page.evaluate(() => getComputedStyle(document.getElementById('loadSample')).backgroundColor);
  assert.equal(darkSecondaryBg, 'rgb(26, 51, 45)', `Expected dark secondary button bg rgb(26, 51, 45), got ${darkSecondaryBg}`);
  await page.screenshot({ path: path.join(screenshotsDir, '05-深色模式-桌面.png'), fullPage: true, animations: 'disabled' });

  // Verify ZERO FOUC on reload in dark mode (theme attribute set synchronously before DOMContentLoaded / CSS paint)
  const foucPage = await context.newPage();
  await foucPage.clock.setFixedTime(new Date('2026-10-29T12:00:00.000Z'));
  await foucPage.addInitScript(() => {
    window.__foucObservedLight = false;
    window.__themeHistory = [];
    const obs = new MutationObserver(() => {
      const root = document.documentElement;
      if (root && root.dataset && root.dataset.theme) {
        window.__themeHistory.push(root.dataset.theme);
        if (root.dataset.theme === 'light') window.__foucObservedLight = true;
      }
    });
    obs.observe(document, { subtree: true, attributes: true, attributeFilter: ['data-theme'] });
    document.addEventListener('DOMContentLoaded', () => {
      window.__themeAtDCL = document.documentElement.dataset.theme;
      window.__bgAtDCL = getComputedStyle(document.documentElement).backgroundColor;
    });
  });
  await foucPage.goto(baseUrl);
  const foucResult = await foucPage.evaluate(() => ({
    observedLight: window.__foucObservedLight,
    themeAtDCL: window.__themeAtDCL,
    bgAtDCL: window.__bgAtDCL
  }));
  assert.equal(foucResult.observedLight, false, 'Dark mode flashed light during reload');
  assert.equal(foucResult.themeAtDCL, 'dark');
  assert.equal(foucResult.bgAtDCL, 'rgb(12, 20, 18)');
  await foucPage.close();

  // 5. 100-char unbroken title 0px overflow test across 1440 / 390 / 320
  await page.getByRole('button', { name: '浅色' }).click();
  const longToken = 'X'.repeat(100);
  await page.locator('#title').fill(longToken);
  await page.locator('#question').fill(`是否能正确折行显示超长无空格标识 ${longToken}？`);
  await page.locator('#probability').fill('55');
  await page.locator('#dueDate').fill('2026-11-05');
  await page.locator('#reasons').fill('测试超长连续字符折行');
  await page.getByRole('button', { name: '保存事前预测' }).click();
  for (const vp of [{ width: 1440, height: 900 }, { width: 390, height: 844 }, { width: 320, height: 568 }]) {
    await page.setViewportSize(vp);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.equal(overflow <= 0, true, `Overflow ${overflow}px at ${vp.width}px with 100-char title`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });

  // 6. Edit vs Resolve conflict reset test
  const longCard = page.locator('.decision-card').filter({ hasText: longToken });
  await longCard.getByRole('button', { name: '修订事前预测' }).click();
  assert.equal(await page.locator('#cancelEdit').isVisible(), true);
  assert.equal(await page.locator('#title').isDisabled(), true);
  await longCard.getByRole('button', { name: '追加实际结果' }).click();
  await longCard.locator('[name=outcome]').selectOption('1');
  await longCard.locator('[name=summary]').fill('修订中直接追加结果应重置左侧表单。');
  await longCard.getByRole('button', { name: '保存实际结果' }).click();
  assert.equal(await page.locator('#cancelEdit').isHidden(), true);
  assert.equal(await page.locator('#title').isEnabled(), true);
  assert.equal(await page.locator('#newTitle').innerText(), '记录事前预测');

  // 7. Review draft preservation + filter switch confirmation + sessionStorage restore
  await page.locator('#title').fill('复查草稿保护测试');
  await page.locator('#question').fill('切换筛选或刷新时，未保存复查草稿是否被保护？');
  await page.locator('#probability').fill('65');
  await page.locator('#dueDate').fill('2026-11-10');
  await page.locator('#reasons').fill('验证草稿保护机制');
  await page.getByRole('button', { name: '保存事前预测' }).click();

  const draftCard = page.locator('.decision-card').filter({ hasText: '复查草稿保护测试' });
  await draftCard.getByRole('button', { name: '追加实际结果' }).click();
  await draftCard.locator('[name=summary]').fill('尚未提交的重要复查草稿内容');
  assert.equal(await page.locator('#exportJson').isDisabled(), true);
  assert.equal(await page.locator('#exportHint').isVisible(), true);
  await page.locator('[data-filter="resolved"]').click();
  assert.equal(await page.locator('#pendingAction').isVisible(), true);
  await page.locator('#cancelAction').click();
  assert.equal(await draftCard.locator('[name=summary]').inputValue(), '尚未提交的重要复查草稿内容');

  // Reload page -> sessionStorage restores review draft!
  await page.reload();
  const reloadedDraftCard = page.locator('.decision-card').filter({ hasText: '复查草稿保护测试' });
  await reloadedDraftCard.getByRole('button', { name: '继续填写复查草稿' }).click();
  assert.equal(await reloadedDraftCard.locator('[name=summary]').inputValue(), '尚未提交的重要复查草稿内容');
  await reloadedDraftCard.locator('[data-cancel-review]').click();
  assert.equal(await page.locator('#exportJson').isEnabled(), true);

  // 8. CJK IME composition guard test (Cmd+Enter while composing must NOT submit!)
  const countBeforeIme = await page.locator('#totalMetric').innerText();
  await page.locator('#title').fill('输入法保护测试');
  await page.locator('#question').fill('中文选词按回车是否被拦截？');
  await page.locator('#probability').fill('50');
  await page.locator('#dueDate').fill('2026-11-10');
  await page.locator('#reasons').fill('测试 IME isComposing');
  await page.evaluate(() => {
    const reasons = document.getElementById('reasons');
    reasons.focus();
    document.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    reasons.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true, cancelable: true }));
  });
  assert.equal(await page.locator('#totalMetric').innerText(), countBeforeIme, 'IME composing Cmd+Enter must not submit');
  await page.evaluate(() => {
    const reasons = document.getElementById('reasons');
    document.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    reasons.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true, cancelable: true }));
  });
  assert.equal(Number(await page.locator('#totalMetric').innerText()), Number(countBeforeIme) + 1);

  // 9. `?today=` Simulation Quarantine Zero-Overwrite + Sandbox Isolation test
  const rawRealLedgerBefore = await page.evaluate(() => {
    const existing = JSON.parse(localStorage.getItem('decisionReviewWorkbench.v2'));
    existing.decisions.unshift({
      id: 'future-relative-to-sim',
      origin: 'user',
      title: '模拟日期之后的真实已复查记录',
      question: '打开更早的 ?today= 时，真实账本是否绝对不被覆盖？',
      createdAt: '2026-10-20T00:00:00.000Z',
      forecastVersions: [{ probability: 75, dueDate: '2026-10-28', reasons: '真实理由', evidence: '', createdAt: '2026-10-20T00:00:00.000Z' }],
      review: { outcome: 1, reviewedOn: '2026-10-29', reviewedAt: '2026-10-29T05:00:00.000Z', summary: '真实结果', bias: '未判断', nextTest: '' }
    });
    const raw = JSON.stringify(existing);
    localStorage.setItem('decisionReviewWorkbench.v2', raw);
    sessionStorage.removeItem('decisionReviewWorkbench.sim.v2');
    return raw;
  });

  // Navigate to ?today=2026-10-28 (earlier than real reviewedOn 2026-10-29) -> MUST enter Quarantine Mode and preserve localStorage!
  await page.goto(`${baseUrl}?today=2026-10-28`);
  assert.equal(await page.locator('#quarantinePanel').isVisible(), true);
  assert.equal(await page.locator('#quarantineRemoveToday').isVisible(), true);
  assert.equal(await page.locator('#submitDecision').isDisabled(), true);
  assert.equal(await page.evaluate(() => localStorage.getItem('decisionReviewWorkbench.v2')), rawRealLedgerBefore);
  assert.doesNotMatch(await page.locator('#storageStatus').innerText(), /。。/);

  // Reset inside simulation sandbox -> writes ONLY to sessionStorage, NEVER overwrites localStorage!
  await page.locator('#quarantineResetTrigger').click();
  await page.locator('#quarantineResetConfirm').click();
  assert.equal(await page.locator('#quarantinePanel').isHidden(), true);
  await page.getByRole('button', { name: '载入合成示例' }).click();
  assert.equal(await page.locator('#totalMetric').innerText(), '2');
  await page.reload();
  assert.equal(await page.locator('#totalMetric').innerText(), '2');
  assert.equal(await page.evaluate(() => localStorage.getItem('decisionReviewWorkbench.v2')), rawRealLedgerBefore);

  // 10. Corrupted localStorage Quarantine Zero-Overwrite (Normal Mode)
  await page.goto(baseUrl);
  await page.evaluate(() => localStorage.setItem('decisionReviewWorkbench.v2', '{corrupted-raw-payload'));
  await page.reload();
  assert.equal(await page.locator('#quarantinePanel').isVisible(), true);
  assert.equal(await page.locator('#quarantineExportJson').isEnabled(), true);
  assert.equal(await page.locator('#submitDecision').isDisabled(), true);
  assert.equal(await page.evaluate(() => localStorage.getItem('decisionReviewWorkbench.v2')), '{corrupted-raw-payload');
  assert.doesNotMatch(await page.locator('#storageStatus').innerText(), /。。/);
  await page.locator('#quarantineResetTrigger').click();
  await page.locator('#quarantineResetConfirm').click();
  assert.equal(await page.locator('#quarantinePanel').isHidden(), true);
  assert.equal(await page.locator('#totalMetric').innerText(), '0');

  // 11. 2,000-Decision Scalability & Pagination (DOM nodes < 3,000) + Search + Empty-Filter State
  await page.evaluate(() => {
    const decisions = [];
    for (let i = 0; i < 2000; i += 1) {
      decisions.push({
        id: `scale-${String(i).padStart(4, '0')}`,
        origin: 'user',
        title: i === 1999 ? '压测目标针：唯一关键词检索验证' : `压测决策条目 #${i + 1}`,
        question: `第 ${i + 1} 条规模测试问题是否正常分页？`,
        createdAt: '2026-10-20T00:00:00.000Z',
        forecastVersions: [{
          probability: (i * 7) % 101,
          dueDate: i % 2 === 0 ? '2026-10-28' : '2026-11-10',
          reasons: '规模分页性能验证',
          evidence: '',
          createdAt: '2026-10-20T00:00:00.000Z'
        }],
        review: null
      });
    }
    localStorage.setItem('decisionReviewWorkbench.v2', JSON.stringify({ version: 2, isSample: false, legacyNotes: [], decisions }));
  });
  await page.reload();
  assert.equal(await page.locator('#totalMetric').innerText(), '2000');
  assert.equal(await page.locator('.decision-card').count(), 25);
  const domNodeCount = await page.evaluate(() => document.querySelectorAll('*').length);
  assert.equal(domNodeCount < 3000, true, `Expected DOM count < 3000 for 2000 decisions, got ${domNodeCount}`);
  assert.equal(await page.locator('#paginationBar').isVisible(), true);
  assert.match(await page.locator('#pageInfo').innerText(), /第 1 \/ 80 页/);
  await page.locator('#nextPage').click();
  assert.match(await page.locator('#pageInfo').innerText(), /第 2 \/ 80 页/);

  // Search needle & zero-match empty state with 1-click reset
  await page.locator('#searchInput').fill('唯一关键词检索验证');
  assert.equal(await page.locator('.decision-card').count(), 1);
  await page.locator('#searchInput').fill('绝对不存在的查询词99999');
  assert.equal(await page.locator('#emptyState').isVisible(), true);
  assert.equal(await page.locator('#resetFiltersBtn').isVisible(), true);
  await page.locator('#resetFiltersBtn').click();
  assert.equal(await page.locator('.decision-card').count(), 25);

  // 12. Legacy v1 migration, XSS escaping, malformed import, and 10MB import cap
  await clearAppStorage(page);
  await page.evaluate(() => localStorage.setItem('decision-lab-20261026-v1', JSON.stringify({ before: '旧版事前原文', after: '旧版事后原文' })));
  await page.reload();
  assert.equal(await page.locator('#legacyPanel').isVisible(), true);
  await page.getByRole('button', { name: '导入旧版原文' }).click();
  assert.equal(await page.locator('.legacy-note').count(), 1);

  await page.locator('#title').fill('<img src=x onerror=alert(1)>');
  await page.locator('#question').fill('用户文本会不会按普通文字呈现？');
  await page.locator('#probability').fill('50');
  await page.locator('#dueDate').fill('2026-11-01');
  await page.locator('#reasons').fill('测试 textContent 渲染');
  await page.getByRole('button', { name: '保存事前预测' }).click();
  assert.equal(await page.locator('.decision-card img').count(), 0);
  assert.match(await page.locator('.decision-card h3').innerText(), /<img/);

  // Malformed import rejected atomically
  await page.locator('#importFile').setInputFiles({ name: 'malformed.json', mimeType: 'application/json', buffer: Buffer.from('{bad') });
  await page.waitForFunction(() => document.getElementById('storageStatus').textContent.includes('导入检查失败'));
  assert.equal(await page.locator('#totalMetric').innerText(), '1');

  // >10MB file rejected before parsing
  await page.locator('#importFile').setInputFiles({ name: 'oversize.json', mimeType: 'application/json', buffer: Buffer.alloc(10 * 1024 * 1024 + 16, ' ') });
  await page.waitForFunction(() => document.getElementById('storageStatus').textContent.includes('超过 10 MB'));
  assert.equal(await page.locator('#totalMetric').innerText(), '1');

  // 13. Storage write blocked (QuotaExceededError / SecurityError) graceful fallback
  const failedContext = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'UTC' });
  await failedContext.addInitScript(() => {
    Object.defineProperty(Storage.prototype, 'setItem', {
      configurable: true,
      value() { throw new DOMException('blocked', 'SecurityError'); }
    });
  });
  const failedPage = await failedContext.newPage();
  await failedPage.clock.setFixedTime(new Date('2026-10-29T12:00:00.000Z'));
  await failedPage.goto(baseUrl);
  await failedPage.locator('#title').fill('保存受限恢复测试');
  await failedPage.locator('#question').fill('无写入权限时，内存数据是否仍可导出？');
  await failedPage.locator('#probability').fill('50');
  await failedPage.locator('#dueDate').fill('2026-11-01');
  await failedPage.locator('#reasons').fill('浏览器隐私策略禁止写入存储');
  await failedPage.getByRole('button', { name: '保存事前预测' }).click();
  assert.equal(await failedPage.locator('#permissionNotice').isVisible(), true);
  assert.equal(await failedPage.locator('#totalMetric').innerText(), '1');
  assert.equal(await failedPage.getByRole('button', { name: '导出已提交的当前内存记录 JSON' }).isEnabled(), true);
  await failedContext.close();

  assert.deepEqual(errors, [], `Console/page errors: ${errors.join('; ')}`);
  assert.deepEqual(externalRequests, [], `Unexpected external requests: ${externalRequests.join('; ')}`);

  await context.close();
  await browser.close();
  process.stdout.write(
    `Playwright verification PASS (${targetFile}): 1440/768/390/320 0px overflow, dark 0-FOUC, ` +
    `2000-decision DOM=${domNodeCount} (<3000), quarantine 0-overwrite, edit+resolve reset, ` +
    `review draft preservation, IME guard, all <label> bound, 0 console errors, 0 external requests\n`
  );
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
