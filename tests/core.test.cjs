'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../core.js');

const baseInput = { title: '是否完成测试', question: '到期前是否完成全部测试？', probability: 70, dueDate: '2026-11-01', reasons: '已有测试清单', evidence: '本机记录' };
function decision(overrides = {}, now = '2026-10-29T00:00:00.000Z', timeZone = 'UTC') {
  const result = core.createDecision({ ...baseInput, ...overrides }, now, 'x', timeZone);
  assert.equal(result.ok, true);
  return result.value;
}
function resolve(item, input = {}, today = '2026-11-02', now = '2026-11-02T00:00:00.000Z', timeZone = 'UTC') {
  return core.resolveDecision(item, { outcome: 1, reviewedOn: '2026-11-01', summary: '完成', bias: '未判断', nextTest: '', ...input }, today, now, timeZone);
}

test('0% 与 100% 概率都有效', () => {
  assert.equal(core.createDecision({ ...baseInput, probability: 0 }, '2026-10-29T00:00:00Z', 'a', 'UTC').ok, true);
  assert.equal(core.createDecision({ ...baseInput, probability: 100 }, '2026-10-29T00:00:00Z', 'b', 'UTC').ok, true);
});

test('小数、越界概率与非十进制数字写法被拒绝', () => {
  for (const invalid of [50.5, 101, -1, NaN, Infinity, '0x10', '1e2', '+50', '-5', '50.0', '1_0', '10px']) {
    assert.equal(core.createDecision({ ...baseInput, probability: invalid }, '2026-10-29T00:00:00Z', 'n', 'UTC').ok, false, String(invalid));
    assert.equal(resolve(decision(), { outcome: invalid }).ok, false, String(invalid));
  }
});

test('空白和非数字类型不能被强制转换为零概率或未发生', () => {
  for (const invalid of ['', '  ', null, undefined, false, true, [], [0], {}]) {
    assert.equal(core.createDecision({ ...baseInput, probability: invalid }, '2026-10-29T00:00:00Z', 'a', 'UTC').ok, false);
    assert.equal(core.reviseForecast(decision(), { ...baseInput, probability: invalid }, '2026-10-30T00:00:00Z', 'UTC').ok, false);
    assert.equal(resolve(decision(), { outcome: invalid }).ok, false);
  }
});

test('表单中的零概率和未发生字符串仍然有效', () => {
  assert.equal(core.createDecision({ ...baseInput, probability: '0' }, '2026-10-29T00:00:00Z', 'a', 'UTC').ok, true);
  const result = resolve(decision(), { outcome: '0' });
  assert.equal(result.ok, true);
  assert.equal(result.value.review.outcome, 0);
});

test('不存在的日期被拒绝', () => {
  assert.equal(core.createDecision({ ...baseInput, dueDate: '2026-02-30' }, '2026-10-29T00:00:00Z', 'a', 'UTC').ok, false);
});

test('defaultTimeZone 返回合法 IANA 时区，跨日边界按指定时区正确计算', () => {
  const detected = core.defaultTimeZone();
  assert.equal(typeof detected, 'string');
  assert.equal(core.isValidTimeZone(detected), true);
  assert.equal(core.calendarDay('2026-10-29T16:30:00.000Z', 'UTC'), '2026-10-29');
  assert.equal(core.calendarDay('2026-10-29T16:30:00.000Z', 'Etc/GMT-8'), '2026-10-30');
  assert.equal(core.calendarDay('2026-10-30T02:30:00.000Z', 'UTC'), '2026-10-30');
  assert.equal(core.calendarDay('2026-10-30T02:30:00.000Z', 'America/New_York'), '2026-10-29');
  assert.equal(core.calendarDay('2026-10-29T16:30:00.000Z', 'Invalid/Zone'), null);
});

test('修改预测新增版本并保留原预测', () => {
  const first = decision();
  const changed = core.reviseForecast(first, { ...baseInput, probability: 40 }, '2026-10-30T00:00:00Z', 'UTC');
  assert.equal(changed.ok, true);
  assert.equal(changed.value.forecastVersions.length, 2);
  assert.equal(changed.value.forecastVersions[0].probability, 70);
});

test('记录结果后不能修改预测，且缺失对象被安全拦截', () => {
  const resolved = resolve(decision()).value;
  assert.equal(core.reviseForecast(resolved, baseInput, '2026-11-03T00:00:00Z', 'UTC').ok, false);
  assert.equal(core.reviseForecast(undefined, baseInput, '2026-11-03T00:00:00Z', 'UTC').ok, false);
  assert.equal(core.resolveDecision(undefined, { outcome: 1, reviewedOn: '2026-11-01', summary: 'x', bias: '未判断', nextTest: '' }, '2026-11-02', '2026-11-02T00:00:00Z', 'UTC').ok, false);
});

test('实际结果只接受二元值', () => {
  assert.equal(resolve(decision(), { outcome: 2 }).ok, false);
});

test('到期前、到期当天、到期后和已复查状态分开', () => {
  const past = decision({ dueDate: '2026-10-28' });
  const today = decision({ dueDate: '2026-10-29' });
  const future = decision({ dueDate: '2026-10-30' });
  const resolved = core.resolveDecision(future, { outcome: 0, reviewedOn: '2026-10-29', summary: '未完成', bias: '执行偏差', nextTest: '' }, '2026-10-29', '2026-10-29T12:00:00.000Z', 'UTC').value;
  assert.equal(core.statusOf(past, '2026-10-29'), 'overdue');
  assert.equal(core.statusOf(today, '2026-10-29'), 'overdue');
  assert.equal(core.statusOf(future, '2026-10-29'), 'open');
  assert.equal(core.statusOf(resolved, '2026-10-29'), 'resolved');
});

test('Brier 分数只统计已复查记录', () => {
  const d1 = resolve(decision({ probability: 100 })).value;
  const d2 = resolve(decision({ probability: 0 }), { summary: '发生' }).value;
  const stats = core.calibration([d1, d2, decision()]);
  assert.equal(stats.count, 2);
  assert.equal(stats.brier, 0.5);
});

test('合成示例与真实记录共存时，真实校准与详细仪表盘均排除合成记录', () => {
  const synthetic = resolve({ ...decision({ probability: 0 }), origin: 'synthetic' }, { summary: '合成结果', bias: '锚定' }).value;
  const user1 = resolve(decision({ probability: 80 }), { outcome: 1, summary: '真实结果1', bias: '执行偏差' }).value;
  const user2 = resolve(decision({ probability: 20 }), { outcome: 0, summary: '真实结果2', bias: '执行偏差' }).value;
  const stats = core.calibration([synthetic, user1, user2]);
  assert.equal(stats.count, 2);
  assert.ok(Math.abs(stats.brier - 0.04) < 1e-9);
  assert.equal(core.calibration([synthetic]).count, 0);

  const details = core.calibrationDetails([synthetic, user1, user2], 'user');
  assert.equal(details.count, 2);
  assert.equal(details.baselineBrier, 0.25);
  assert.ok(Math.abs(details.brierSkillScore - 0.84) < 1e-9);
  assert.equal(details.buckets.length, 5);
  assert.equal(details.buckets[1].count, 1); // 20-39%
  assert.equal(details.buckets[4].count, 1); // 80-100%
  assert.deepEqual(details.biasBreakdown, [{ bias: '执行偏差', count: 2 }]);
});

test('无已复查记录时不伪造 Brier 分数', () => {
  assert.deepEqual(core.calibration([decision()]), { count: 0, brier: null, averageProbability: null, outcomeRate: null });
  const details = core.calibrationDetails([decision()]);
  assert.equal(details.count, 0);
  assert.equal(details.brierSkillScore, null);
  assert.deepEqual(details.biasBreakdown, []);
});

test('重复决策编号使整份备份失败', () => {
  const item = decision();
  const state = { version: 2, isSample: false, legacyNotes: [], decisions: [item, item] };
  assert.equal(core.validateState(state, '2026-11-02', '2026-11-02T00:00:00.000Z', 'UTC').ok, false);
});

test('备份导入不执行用户 HTML', () => {
  const item = decision({ title: '<img src=x onerror=alert(1)>' });
  const parsed = core.parseBackup(JSON.stringify({ version: 2, isSample: false, legacyNotes: [], decisions: [item] }), '2026-11-02', '2026-11-02T00:00:00.000Z', 'UTC');
  assert.equal(parsed.ok, true);
  assert.equal(parsed.value.decisions[0].title, '<img src=x onerror=alert(1)>');
});

test('无效 JSON 原子拒绝', () => assert.equal(core.parseBackup('{bad', '2026-11-02', '2026-11-02T00:00:00.000Z', 'UTC').ok, false));

test('宽松日期字符串不能冒充 ISO 时间戳', () => {
  for (const invalid of ['1', '2', '2026-10-29']) {
    const state = { version: 2, isSample: false, legacyNotes: [], decisions: [{ ...decision(), createdAt: invalid }] };
    assert.equal(core.validateState(state, '2026-11-02', '2026-11-02T00:00:00.000Z', 'UTC').ok, false);
  }
});

test('预测版本必须按时间排序', () => {
  const revised = core.reviseForecast(decision(), { ...baseInput, probability: 60 }, '2026-10-30T00:00:00.000Z', 'UTC').value;
  revised.forecastVersions[0].createdAt = '2026-10-31T00:00:00.000Z';
  assert.equal(core.validateState({ version: 2, isSample: false, legacyNotes: [], decisions: [revised] }, '2026-11-02', '2026-11-02T00:00:00.000Z', 'UTC').ok, false);
});

test('复查写入时间不能早于最后预测版本', () => {
  const item = decision();
  item.review = { outcome: 1, reviewedOn: '2026-11-01', reviewedAt: '2026-10-28T00:00:00.000Z', summary: '发生', bias: '未判断', nextTest: '' };
  assert.equal(core.validateState({ version: 2, isSample: false, legacyNotes: [], decisions: [item] }, '2026-11-02', '2026-11-02T00:00:00.000Z', 'UTC').ok, false);
});

test('未来复查日期和未来写入时间都被直接与导入校验拒绝', () => {
  assert.equal(core.resolveDecision(decision(), { outcome: 1, reviewedOn: '2099-01-01', summary: '未来', bias: '未判断', nextTest: '' }, '2026-11-02', '2026-11-02T00:00:00.000Z', 'UTC').ok, false);
  const item = resolve(decision()).value;
  item.review.reviewedAt = '2099-01-01T00:00:00.000Z';
  const payload = JSON.stringify({ version: 2, isSample: false, legacyNotes: [], decisions: [item] });
  assert.equal(core.parseBackup(payload, '2026-11-02', '2026-11-02T00:00:00.000Z', 'UTC').ok, false);
});

test('解析结果自动写入不可由输入覆盖的 reviewedAt', () => {
  const result = core.resolveDecision(decision(), { outcome: 1, reviewedOn: '2026-11-01', reviewedAt: '2099-01-01T00:00:00.000Z', summary: '完成', bias: '未判断', nextTest: '' }, '2026-11-02', '2026-11-02T03:04:05.000Z', 'UTC');
  assert.equal(result.ok, true);
  assert.equal(result.value.review.reviewedAt, '2026-11-02T03:04:05.000Z');
});

test('自报复查日期早于最后预测在指定时区（Etc/GMT-8 与 America/New_York）的日历日时拒绝', () => {
  // 2026-10-29T16:30:00Z is 2026-10-30 in Etc/GMT-8, 2026-10-29 in UTC
  const itemPlus8 = core.createDecision({ ...baseInput, dueDate: '2026-10-30' }, '2026-10-29T16:30:00.000Z', 'g8', 'Etc/GMT-8').value;
  const earlyPlus8 = core.resolveDecision(itemPlus8, { outcome: 1, reviewedOn: '2026-10-29', summary: '过早', bias: '未判断', nextTest: '' }, '2026-10-30', '2026-10-30T01:00:00.000Z', 'Etc/GMT-8');
  assert.equal(earlyPlus8.ok, false);

  // Under UTC, 2026-10-29 is valid same-day review for that same timestamp!
  const sameDayUtc = core.resolveDecision(itemPlus8, { outcome: 1, reviewedOn: '2026-10-29', summary: 'UTC同日', bias: '未判断', nextTest: '' }, '2026-10-30', '2026-10-30T01:00:00.000Z', 'UTC');
  assert.equal(sameDayUtc.ok, true);

  // 2026-10-30T02:30:00Z is 2026-10-29 in America/New_York
  const itemNy = core.createDecision({ ...baseInput, dueDate: '2026-10-30' }, '2026-10-30T02:30:00.000Z', 'ny', 'America/New_York').value;
  const earlyNy = core.resolveDecision(itemNy, { outcome: 1, reviewedOn: '2026-10-28', summary: '过早', bias: '未判断', nextTest: '' }, '2026-10-30', '2026-10-30T12:00:00.000Z', 'America/New_York');
  assert.equal(earlyNy.ok, false);
  const sameDayNy = core.resolveDecision(itemNy, { outcome: 1, reviewedOn: '2026-10-29', summary: 'NY同日', bias: '未判断', nextTest: '' }, '2026-10-30', '2026-10-30T12:00:00.000Z', 'America/New_York');
  assert.equal(sameDayNy.ok, true);
});

test('自报复查日期与最后预测的 Etc/GMT-8 日历日相同可保存，导入早于该日历日被拒绝', () => {
  const item = core.createDecision({ ...baseInput, dueDate: '2026-10-30' }, '2026-10-29T16:30:00.000Z', 'g8', 'Etc/GMT-8').value;
  const sameDay = core.resolveDecision(item, { outcome: 1, reviewedOn: '2026-10-30', summary: '同日自报', bias: '未判断', nextTest: '' }, '2026-10-30', '2026-10-30T01:00:00.000Z', 'Etc/GMT-8');
  assert.equal(sameDay.ok, true);

  item.review = { outcome: 1, reviewedOn: '2026-10-29', reviewedAt: '2026-10-30T01:00:00.000Z', summary: '过早', bias: '未判断', nextTest: '' };
  const payload = JSON.stringify({ version: 2, isSample: false, legacyNotes: [], decisions: [item] });
  assert.equal(core.parseBackup(payload, '2026-10-30', '2026-10-30T01:00:00.000Z', 'Etc/GMT-8').ok, false);
});

test('决策数组中的 null、字符串和数组均被安全拒绝', () => {
  for (const invalid of [null, 'record', []]) {
    const parsed = core.parseBackup(JSON.stringify({ version: 2, isSample: false, legacyNotes: [], decisions: [invalid] }), '2026-11-02', '2026-11-02T00:00:00.000Z', 'UTC');
    assert.equal(parsed.ok, false);
  }
});

test('旧版原文数组中的 null、字符串和数组均被安全拒绝', () => {
  for (const invalid of [null, 'record', []]) {
    const parsed = core.parseBackup(JSON.stringify({ version: 2, isSample: false, legacyNotes: [invalid], decisions: [] }), '2026-11-02', '2026-11-02T00:00:00.000Z', 'UTC');
    assert.equal(parsed.ok, false);
  }
});

test('混合有效与 null 的导入失败且原状态不变', () => {
  const original = { version: 2, isSample: false, legacyNotes: [], decisions: [decision()] };
  const before = JSON.stringify(original);
  const malformed = { ...original, decisions: [original.decisions[0], null] };
  assert.equal(core.parseBackup(JSON.stringify(malformed), '2026-11-02', '2026-11-02T00:00:00.000Z', 'UTC').ok, false);
  assert.equal(JSON.stringify(original), before);
});

test('旧版原文迁移不制造概率和结果', () => {
  const migrated = core.parseLegacy(JSON.stringify({ before: '原始事前文本', after: '原始事后文本' }), '2026-10-29T00:00:00Z', 'legacy');
  assert.equal(migrated.ok, true);
  assert.equal(migrated.value.before, '原始事前文本');
  assert.equal('probability' in migrated.value, false);
});

test('空旧版记录被拒绝', () => assert.equal(core.parseLegacy(JSON.stringify({ before: '', after: '' })).ok, false));

test('JSON 往返保留预测历史和复查', () => {
  const first = decision();
  const revised = core.reviseForecast(first, { ...baseInput, probability: 55 }, '2026-10-30T00:00:00Z', 'UTC').value;
  const resolved = resolve(revised, { outcome: 0, summary: '未完成', bias: '过度自信', nextTest: '缩小范围' }).value;
  const state = { version: 2, isSample: false, legacyNotes: [], decisions: [resolved] };
  const parsed = core.parseBackup(JSON.stringify(state), '2026-11-02', '2026-11-02T00:00:00.000Z', 'UTC');
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.value, state);
});

test('queryDecisions 支持筛选、关键词检索与四种排序', () => {
  const a = decision({ title: 'Alpha 产品上线', probability: 90, dueDate: '2026-11-05' }, '2026-10-28T00:00:00.000Z');
  const b = decision({ title: 'Beta 渠道实验', probability: 30, dueDate: '2026-10-29' }, '2026-10-29T00:00:00.000Z');
  const c = resolve(decision({ title: 'Gamma 复盘', probability: 60, dueDate: '2026-10-27' }, '2026-10-27T00:00:00.000Z'), { summary: '出现过度自信', bias: '过度自信' }).value;
  const items = [a, b, c];

  assert.deepEqual(core.queryDecisions(items, { filter: 'all', sort: 'due-asc', today: '2026-10-29' }).map((d) => d.title), ['Beta 渠道实验', 'Alpha 产品上线', 'Gamma 复盘']);
  assert.deepEqual(core.queryDecisions(items, { filter: 'all', sort: 'newest', today: '2026-10-29' }).map((d) => d.title), ['Beta 渠道实验', 'Alpha 产品上线', 'Gamma 复盘']);
  assert.deepEqual(core.queryDecisions(items, { filter: 'all', sort: 'prob-desc', today: '2026-10-29' }).map((d) => d.title), ['Alpha 产品上线', 'Gamma 复盘', 'Beta 渠道实验']);
  assert.deepEqual(core.queryDecisions(items, { filter: 'all', sort: 'prob-asc', today: '2026-10-29' }).map((d) => d.title), ['Beta 渠道实验', 'Gamma 复盘', 'Alpha 产品上线']);
  assert.deepEqual(core.queryDecisions(items, { filter: 'all', search: '过度自信', today: '2026-10-29' }).map((d) => d.title), ['Gamma 复盘']);
  assert.deepEqual(core.queryDecisions(items, { filter: 'overdue', today: '2026-10-29' }).map((d) => d.title), ['Beta 渠道实验']);
});

test('Markdown 明示合成示例、完整导出旧版原文并防注入', () => {
  const synthetic = { ...decision({ title: '标题\n## 伪造标题', reasons: '第一行\n## 注入段落\n```js\nalert(1)\n```' }), origin: 'synthetic' };
  const md = core.exportMarkdown({
    version: 2,
    isSample: true,
    decisions: [synthetic, decision()],
    legacyNotes: [{ id: 'legacy-1', importedAt: '2026-10-29T00:00:00Z', before: '旧版事前内容\n````\n防逃逸测试', after: '旧版事后内容' }]
  });
  assert.match(md, /来源：合成示例/);
  assert.match(md, /来源：用户录入/);
  assert.match(md, /不进入校准统计/);
  assert.match(md, /## 标题 ## 伪造标题/);
  assert.doesNotMatch(md, /\n## 伪造标题/);
  assert.doesNotMatch(md, /\n## 注入段落/);
  assert.match(md, /旧版事前内容/);
  assert.match(md, /旧版事后内容/);
  assert.match(md, /`````text/);
});

test('Markdown 展开全部预测版本及复查时间', () => {
  const revised = core.reviseForecast(decision(), { ...baseInput, probability: 55 }, '2026-10-30T00:00:00.000Z', 'UTC').value;
  const resolved = resolve(revised, { outcome: 0 }).value;
  const md = core.exportMarkdown({ version: 2, isSample: false, decisions: [resolved], legacyNotes: [] });
  assert.match(md, /预测版本 1/);
  assert.match(md, /预测版本 2/);
  assert.match(md, /2026-10-29T00:00:00.000Z/);
  assert.match(md, /自报复查日期：2026-11-01/);
  assert.match(md, /复查写入时间：2026-11-02T00:00:00.000Z/);
});

test('Markdown 导出中和危险 URI、混淆实体、外部图片、Setext 标题、孤立 CR 与缩进代码块注入', () => {
  const adversarial = resolve(
    decision({
      title: '标题 [x](java\tscript:alert(1)) [y](javascript&#58;alert(1)) ![p](https://evil.example/x.png)\r坏行',
      question: '问题 [q](javascript:alert(1)) [e](javascript&#x3a;alert(1)) [m](javascript&amp;#58;alert(1))',
      reasons: '第一行\n===\n---\n  - indented\n    four-spaces\r单独回车\njava\u200bscript:alert(2)\nvbscript:msgbox(1)\ndata:text/html,<script>alert(1)</script>\n&#106;avascript&#58;alert(3)',
      evidence: '![img](https://evil.example/pixel.png) \\[bypass](javascript:alert(9))'
    }),
    {
      summary: '结论 ![s](https://evil.example/s.png) [link](javascript&amp;amp;#x3a;alert(4))\n===\n  - nested',
      nextTest: '继续检验 ' + '('.repeat(2000)
    }
  ).value;

  const t0 = Date.now();
  const md = core.exportMarkdown({
    version: 2,
    isSample: false,
    decisions: [adversarial],
    legacyNotes: [{ id: 'leg-1', importedAt: '2026-10-29T00:00:00Z', before: 'a\rb', after: 'c\r\nd' }]
  });
  const elapsedMs = Date.now() - t0;

  // Performance / ReDoS guard
  assert.ok(elapsedMs < 200, `exportMarkdown took too long (${elapsedMs}ms)`);

  // Zero lone CR or raw tab or zero-width char
  assert.equal(md.includes('\r'), false, 'exported Markdown must not contain raw CR');
  assert.equal(md.includes('\t'), false, 'exported Markdown must not contain raw tab');
  assert.equal(/[\u200B-\u200F\u2060\uFEFF]/.test(md), false, 'exported Markdown must not contain zero-width chars');

  // Zero dangerous schemes (raw, tab/space-obfuscated, or entity-encoded)
  assert.doesNotMatch(md, /javascript\s*:/i);
  assert.doesNotMatch(md, /vbscript\s*:/i);
  assert.doesNotMatch(md, /data\s*:/i);
  assert.doesNotMatch(md, /javascript&#/i);
  assert.doesNotMatch(md, /javascript&amp;/i);
  assert.doesNotMatch(md, /&#106;avascript/i);

  // Zero active Markdown external images or links
  assert.doesNotMatch(md, /(?<!\\)!\[[^\]]*\]\(/);
  assert.doesNotMatch(md, /(?<!\\)\[[^\]]*\]\(/);
  assert.match(md, /\\!\\\[p\\\]\\\(https:\/\/evil\.example\/x\.png\\\)/);
  assert.match(md, /\\\[x\\\]\\\(blocked-uri\\\)/);
  assert.match(md, /\\\[y\\\]\\\(blocked-uri\\\)/);
  assert.match(md, /\\\[q\\\]\\\(blocked-uri\\\)/);
  assert.match(md, /\\\[e\\\]\\\(blocked-uri\\\)/);
  assert.match(md, /\\\[m\\\]\\\(blocked-uri\\\)/);

  // Zero unescaped Setext heading underlines or 4-space indented continuation code blocks
  assert.doesNotMatch(md, /\n[ ]*===+[ ]*(\n|$)/);
  assert.doesNotMatch(md, /\n[ ]*---+[ ]*(\n|$)/);
  assert.doesNotMatch(md, /\n {4,}\S/);
  assert.match(md, /\n  \\===/);
  assert.match(md, /\n  \\---/);
  assert.match(md, /\n  \\- indented/);
  assert.match(md, /\n  four-spaces/);
  assert.match(md, /\n  单独回车/);
});
