'use strict';

(function init(root) {
  const VERSION = 2;
  const STORAGE_KEY = 'decisionReviewWorkbench.v2';
  const SIM_STORAGE_KEY = 'decisionReviewWorkbench.sim.v2';
  const DRAFT_KEY = 'decisionReviewWorkbench.draft.v2';
  const THEME_KEY = 'decisionReviewWorkbench.theme';
  const TIME_ZONE_KEY = 'decisionReviewWorkbench.timeZone';
  const LEGACY_KEY = 'decision-lab-20261026-v1';
  const MAX_IMPORT_BYTES = 10 * 1024 * 1024;
  const PAGE_SIZE = 25;
  const BASELINE_BRIER = 0.25;
  const PRESET_TIME_ZONES = ['UTC', 'Etc/GMT-8', 'America/New_York', 'Europe/London', 'Asia/Tokyo'];
  const BIASES = ['未判断', '信息遗漏', '执行偏差', '过度自信', '锚定', '结果偏差', '外部变化', '其他'];
  const CALIBRATION_BUCKETS = [
    { label: '0–19%', min: 0, max: 19 },
    { label: '20–39%', min: 20, max: 39 },
    { label: '40–59%', min: 40, max: 59 },
    { label: '60–79%', min: 60, max: 79 },
    { label: '80–100%', min: 80, max: 100 }
  ];

  function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function isValidTimeZone(timeZone) {
    if (typeof timeZone !== 'string' || !timeZone.trim()) return false;
    try {
      new Intl.DateTimeFormat('en-US', { timeZone }).format(new Date(0));
      return true;
    } catch (_) {
      return false;
    }
  }

  function defaultTimeZone() {
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (tz && isValidTimeZone(tz)) return tz;
    } catch (_) {
      // Fallback to UTC when Intl timezone resolution is unavailable.
    }
    return 'UTC';
  }

  function normalizeTimeZone(timeZone) {
    if (timeZone === undefined || timeZone === null || timeZone === '') return defaultTimeZone();
    return isValidTimeZone(timeZone) ? timeZone : null;
  }

  function isDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return false;
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
  }

  function isIso(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)) return false;
    const date = new Date(value);
    return !Number.isNaN(date.valueOf()) && date.toISOString().replace('.000Z', 'Z') === value.replace('.000Z', 'Z');
  }

  function calendarDay(timestamp, timeZone) {
    if (!isIso(timestamp)) return null;
    const tz = normalizeTimeZone(timeZone);
    if (!tz) return null;
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(new Date(timestamp));
    const values = Object.fromEntries(parts.filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]));
    return `${values.year}-${values.month}-${values.day}`;
  }

  function text(value, max) {
    return typeof value === 'string' && value.trim().length > 0 && value.length <= max;
  }

  function uniqueIds(items) {
    if (!Array.isArray(items) || !items.every(isPlainObject)) return false;
    const ids = items.map((item) => item.id);
    return ids.length === new Set(ids).size;
  }

  function validateForecast(value) {
    if (!isPlainObject(value)) return '预测版本必须是对象。';
    if (!Number.isInteger(value.probability) || value.probability < 0 || value.probability > 100) return '概率必须是 0–100 的整数。';
    if (!isDate(value.dueDate)) return '复查日期无效。';
    if (!text(value.reasons, 4000)) return '预测理由须为 1–4000 字。';
    if (typeof value.evidence !== 'string' || value.evidence.length > 4000) return '事前证据不能超过 4000 字。';
    if (!isIso(value.createdAt)) return '预测版本时间无效。';
    return null;
  }

  function validateReview(value) {
    if (value === null) return null;
    if (!isPlainObject(value)) return '结果复查必须是对象。';
    if (value.outcome !== 0 && value.outcome !== 1) return '实际结果只能是发生或未发生。';
    if (!isDate(value.reviewedOn)) return '复查日期无效。';
    if (!isIso(value.reviewedAt)) return '复查写入时间无效。';
    if (!text(value.summary, 4000)) return '复查结论须为 1–4000 字。';
    if (!BIASES.includes(value.bias)) return '偏差分类无效。';
    if (typeof value.nextTest !== 'string' || value.nextTest.length > 4000) return '下一次检验不能超过 4000 字。';
    return null;
  }

  function validateDecision(value, today, now, timeZone) {
    const tz = normalizeTimeZone(timeZone);
    if (!tz) return '时区设置无效。';
    if (!isPlainObject(value)) return '决策必须是对象。';
    if (!text(value.id, 120)) return '决策编号无效。';
    if (value.origin !== 'user' && value.origin !== 'synthetic') return '记录来源必须是 user 或 synthetic。';
    if (!text(value.title, 200)) return '标题须为 1–200 字。';
    if (!text(value.question, 1000)) return '可检验问题须为 1–1000 字。';
    if (!isIso(value.createdAt)) return '创建时间无效。';
    if (Date.parse(value.createdAt) > Date.parse(now)) return '创建时间不能晚于当前时间。';
    if (!Array.isArray(value.forecastVersions) || value.forecastVersions.length < 1 || value.forecastVersions.length > 50) return '预测版本须为 1–50 条。';
    let previous = value.createdAt;
    for (const forecast of value.forecastVersions) {
      const error = validateForecast(forecast);
      if (error) return error;
      if (Date.parse(forecast.createdAt) < Date.parse(previous)) return '预测版本时间顺序无效。';
      if (Date.parse(forecast.createdAt) > Date.parse(now)) return '预测版本时间不能晚于当前时间。';
      previous = forecast.createdAt;
    }
    const reviewError = validateReview(value.review);
    if (reviewError) return reviewError;
    if (value.review) {
      if (value.review.reviewedOn > today) return '复查日期不能晚于基准日。';
      const minReviewDay = calendarDay(previous, tz);
      if (!minReviewDay || value.review.reviewedOn < minReviewDay) return `复查日期不能早于最后预测版本的日历日（${tz}）。`;
      if (Date.parse(value.review.reviewedAt) < Date.parse(previous)) return '复查写入时间不能早于最后一个预测版本。';
      if (Date.parse(value.review.reviewedAt) > Date.parse(now)) return '复查写入时间不能晚于当前时间。';
    }
    return null;
  }

  function validateLegacyNote(value) {
    return isPlainObject(value) && text(value.id, 120) && isIso(value.importedAt) &&
      typeof value.before === 'string' && value.before.length <= 20000 &&
      typeof value.after === 'string' && value.after.length <= 20000;
  }

  function structuredCloneSafe(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function validateState(input, today, now = new Date().toISOString(), timeZone) {
    const tz = normalizeTimeZone(timeZone);
    if (!tz) return { ok: false, error: '校验时区无效。' };
    const effectiveToday = today || calendarDay(now, tz);
    if (!isDate(effectiveToday) || !isIso(now)) return { ok: false, error: '校验基准时间无效。' };
    if (!isPlainObject(input)) return { ok: false, error: '备份根对象无效。' };
    if (input.version !== VERSION) return { ok: false, error: `只接受版本 ${VERSION} 的备份。` };
    if (typeof input.isSample !== 'boolean') return { ok: false, error: '示例标记无效。' };
    if (!Array.isArray(input.decisions) || input.decisions.length > 5000) return { ok: false, error: '决策列表无效或超过 5000 条。' };
    if (!input.decisions.every(isPlainObject)) return { ok: false, error: '决策列表包含无效条目。' };
    if (!uniqueIds(input.decisions)) return { ok: false, error: '决策编号重复。' };
    for (const decision of input.decisions) {
      const error = validateDecision(decision, effectiveToday, now, tz);
      if (error) return { ok: false, error: `决策 ${decision && decision.id ? decision.id : '未知'}：${error}` };
    }
    const legacyNotes = input.legacyNotes === undefined ? [] : input.legacyNotes;
    if (!Array.isArray(legacyNotes) || legacyNotes.length > 100 || !legacyNotes.every(isPlainObject) || !uniqueIds(legacyNotes) || !legacyNotes.every(validateLegacyNote)) {
      return { ok: false, error: '旧版原文记录无效、重复或超过 100 条。' };
    }
    if (legacyNotes.some((note) => Date.parse(note.importedAt) > Date.parse(now))) return { ok: false, error: '旧版原文导入时间不能晚于当前时间。' };
    const decisions = structuredCloneSafe(input.decisions);
    return { ok: true, value: { version: VERSION, isSample: decisions.some((item) => item.origin === 'synthetic'), decisions, legacyNotes: structuredCloneSafe(legacyNotes) } };
  }

  function emptyState() {
    return { version: VERSION, isSample: false, decisions: [], legacyNotes: [] };
  }

  function makeId(prefix, now, random) {
    return `${prefix}-${now.replace(/\D/g, '').slice(0, 17)}-${random}`;
  }

  function numericInput(value) {
    if (typeof value === 'number') return Number.isInteger(value) ? value : NaN;
    if (typeof value !== 'string') return NaN;
    const trimmed = value.trim();
    if (!/^\d+$/.test(trimmed)) return NaN;
    return Number(trimmed);
  }

  function createDecision(input, now = new Date().toISOString(), random = '0001', timeZone) {
    const tz = normalizeTimeZone(timeZone);
    if (!tz) return { ok: false, error: '时区设置无效。' };
    const decision = {
      id: makeId('decision', now, random),
      origin: 'user',
      title: String(input.title || '').trim(),
      question: String(input.question || '').trim(),
      createdAt: now,
      forecastVersions: [{
        probability: numericInput(input.probability),
        dueDate: input.dueDate,
        reasons: String(input.reasons || '').trim(),
        evidence: String(input.evidence || '').trim(),
        createdAt: now
      }],
      review: null
    };
    const error = validateDecision(decision, calendarDay(now, tz), now, tz);
    return error ? { ok: false, error } : { ok: true, value: decision };
  }

  function reviseForecast(decision, input, now = new Date().toISOString(), timeZone) {
    if (!isPlainObject(decision)) return { ok: false, error: '找不到要修订的决策记录。' };
    if (decision.review !== null) return { ok: false, error: '已有结果的决策不能修改事前预测。' };
    const tz = normalizeTimeZone(timeZone);
    if (!tz) return { ok: false, error: '时区设置无效。' };
    const next = structuredCloneSafe(decision);
    next.forecastVersions.push({
      probability: numericInput(input.probability),
      dueDate: input.dueDate,
      reasons: String(input.reasons || '').trim(),
      evidence: String(input.evidence || '').trim(),
      createdAt: now
    });
    const error = validateDecision(next, calendarDay(now, tz), now, tz);
    return error ? { ok: false, error } : { ok: true, value: next };
  }

  function resolveDecision(decision, input, today, now = new Date().toISOString(), timeZone) {
    if (!isPlainObject(decision)) return { ok: false, error: '找不到要复查的决策记录。' };
    if (decision.review !== null) return { ok: false, error: '这条决策已经记录结果。' };
    const tz = normalizeTimeZone(timeZone);
    if (!tz) return { ok: false, error: '复查时区无效。' };
    const effectiveToday = today || calendarDay(now, tz);
    if (!isDate(effectiveToday) || !isIso(now)) return { ok: false, error: '复查基准时间无效。' };
    const next = structuredCloneSafe(decision);
    next.review = {
      outcome: numericInput(input.outcome),
      reviewedOn: input.reviewedOn,
      reviewedAt: now,
      summary: String(input.summary || '').trim(),
      bias: input.bias,
      nextTest: String(input.nextTest || '').trim()
    };
    const error = validateDecision(next, effectiveToday, now, tz);
    return error ? { ok: false, error } : { ok: true, value: next };
  }

  function activeForecast(decision) {
    return decision.forecastVersions[decision.forecastVersions.length - 1];
  }

  function statusOf(decision, today) {
    if (decision.review) return 'resolved';
    return activeForecast(decision).dueDate <= today ? 'overdue' : 'open';
  }

  function filterDecisions(decisions, filter, today) {
    if (filter === 'all') return decisions.slice();
    return decisions.filter((decision) => statusOf(decision, today) === filter);
  }

  function matchesSearch(decision, query) {
    if (!query) return true;
    const fields = [decision.id, decision.title, decision.question];
    decision.forecastVersions.forEach((version) => {
      fields.push(version.reasons, version.evidence, version.dueDate);
    });
    if (decision.review) {
      fields.push(decision.review.summary, decision.review.bias, decision.review.nextTest, decision.review.reviewedOn);
    }
    return fields.some((value) => typeof value === 'string' && value.toLowerCase().includes(query));
  }

  function queryDecisions(decisions, options = {}) {
    const filter = options.filter || 'all';
    const search = String(options.search || '').trim().toLowerCase();
    const sort = options.sort || 'due-asc';
    const today = options.today || calendarDay(new Date().toISOString());
    const filtered = filterDecisions(decisions, filter, today).filter((item) => matchesSearch(item, search));
    const sorted = filtered.slice();
    if (sort === 'newest') {
      sorted.sort((a, b) => (b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id)));
    } else if (sort === 'prob-desc') {
      sorted.sort((a, b) => (activeForecast(b).probability - activeForecast(a).probability) || b.createdAt.localeCompare(a.createdAt));
    } else if (sort === 'prob-asc') {
      sorted.sort((a, b) => (activeForecast(a).probability - activeForecast(b).probability) || b.createdAt.localeCompare(a.createdAt));
    } else {
      sorted.sort((a, b) => {
        const aResolved = a.review !== null ? 1 : 0;
        const bResolved = b.review !== null ? 1 : 0;
        if (aResolved !== bResolved) return aResolved - bResolved;
        if (aResolved === 1) return b.review.reviewedOn.localeCompare(a.review.reviewedOn) || b.createdAt.localeCompare(a.createdAt);
        return activeForecast(a).dueDate.localeCompare(activeForecast(b).dueDate) || b.createdAt.localeCompare(a.createdAt);
      });
    }
    return sorted;
  }

  function calibration(decisions, origin = 'user') {
    const eligible = decisions.filter((decision) => decision.review !== null && decision.origin === origin);
    if (!eligible.length) return { count: 0, brier: null, averageProbability: null, outcomeRate: null };
    const pairs = eligible.map((decision) => ({ probability: activeForecast(decision).probability / 100, outcome: decision.review.outcome }));
    const sum = (items) => items.reduce((total, item) => total + item, 0);
    return {
      count: pairs.length,
      brier: sum(pairs.map((pair) => (pair.probability - pair.outcome) ** 2)) / pairs.length,
      averageProbability: sum(pairs.map((pair) => pair.probability)) / pairs.length,
      outcomeRate: sum(pairs.map((pair) => pair.outcome)) / pairs.length
    };
  }

  function calibrationDetails(decisions, origin = 'user') {
    const base = calibration(decisions, origin);
    const eligible = decisions.filter((decision) => decision.review !== null && decision.origin === origin);
    const buckets = CALIBRATION_BUCKETS.map((bucket) => {
      const members = eligible.filter((item) => {
        const prob = activeForecast(item).probability;
        return prob >= bucket.min && prob <= bucket.max;
      });
      if (!members.length) {
        return { label: bucket.label, min: bucket.min, max: bucket.max, count: 0, averageProbability: null, outcomeRate: null };
      }
      const probSum = members.reduce((sum, item) => sum + activeForecast(item).probability / 100, 0);
      const outcomeSum = members.reduce((sum, item) => sum + item.review.outcome, 0);
      return {
        label: bucket.label,
        min: bucket.min,
        max: bucket.max,
        count: members.length,
        averageProbability: probSum / members.length,
        outcomeRate: outcomeSum / members.length
      };
    });
    const biasCounts = new Map();
    eligible.forEach((item) => {
      const tag = item.review.bias;
      biasCounts.set(tag, (biasCounts.get(tag) || 0) + 1);
    });
    const biasBreakdown = Array.from(biasCounts.entries())
      .map(([bias, count]) => ({ bias, count }))
      .sort((a, b) => (b.count - a.count) || (BIASES.indexOf(a.bias) - BIASES.indexOf(b.bias)));
    return {
      ...base,
      baselineBrier: BASELINE_BRIER,
      brierSkillScore: base.brier === null ? null : 1 - (base.brier / BASELINE_BRIER),
      buckets,
      biasBreakdown
    };
  }

  function parseBackup(textValue, today, now = new Date().toISOString(), timeZone) {
    if (typeof textValue !== 'string') return { ok: false, error: '备份内容必须是文本。' };
    let parsed;
    try { parsed = JSON.parse(textValue); } catch (_) { return { ok: false, error: 'JSON 格式无效。' }; }
    try { return validateState(parsed, today, now, timeZone); } catch (_) { return { ok: false, error: '备份结构无效。' }; }
  }

  function parseLegacy(textValue, now = new Date().toISOString(), random = '0001') {
    let parsed;
    try { parsed = JSON.parse(textValue); } catch (_) { return { ok: false, error: '旧版记录不是有效 JSON。' }; }
    if (!isPlainObject(parsed) || typeof parsed.before !== 'string' || typeof parsed.after !== 'string') return { ok: false, error: '旧版记录缺少 before 或 after 原文。' };
    if (!parsed.before.trim() && !parsed.after.trim()) return { ok: false, error: '旧版两份原文都是空白。' };
    if (parsed.before.length > 20000 || parsed.after.length > 20000) return { ok: false, error: '旧版原文超过 20000 字限制。' };
    return { ok: true, value: { id: makeId('legacy', now, random), importedAt: now, before: parsed.before, after: parsed.after } };
  }

  function normalizeMdControls(value) {
    return String(value || '')
      .replace(/\r\n?/g, '\n')
      .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, '')
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, '');
  }

  function decodeEntitiesBounded(input, maxPasses = 6) {
    let current = String(input || '');
    for (let pass = 0; pass < maxPasses; pass += 1) {
      const next = current
        .replace(/&#x([0-9a-fA-F]{1,6});?/gi, (_, hex) => {
          const cp = parseInt(hex, 16);
          if (!Number.isFinite(cp) || cp < 0 || cp > 0x10ffff) return '';
          return cp === 10 || cp === 13 ? ' ' : String.fromCodePoint(cp);
        })
        .replace(/&#(\d{1,7});?/g, (_, dec) => {
          const cp = parseInt(dec, 10);
          if (!Number.isFinite(cp) || cp < 0 || cp > 0x10ffff) return '';
          return cp === 10 || cp === 13 ? ' ' : String.fromCodePoint(cp);
        })
        .replace(/&colon;/gi, ':')
        .replace(/&tab;/gi, '\t')
        .replace(/&newline;/gi, ' ')
        .replace(/&amp;/gi, '&');
      if (next === current) break;
      current = next;
    }
    return normalizeMdControls(current).replace(/\n/g, ' ');
  }

  const SCHEME_COLON_RE = /(?<![A-Za-z0-9_])(?:j[ \t]*a[ \t]*v[ \t]*a[ \t]*s[ \t]*c[ \t]*r[ \t]*i[ \t]*p[ \t]*t|v[ \t]*b[ \t]*s[ \t]*c[ \t]*r[ \t]*i[ \t]*p[ \t]*t|d[ \t]*a[ \t]*t[ \t]*a)[ \t]*(?::|(?:&(?:amp;)*)(?:#0*58;?|#x0*3a;?|colon;?))/gi;

  function isDangerousUri(raw) {
    const decoded = decodeEntitiesBounded(raw, 6)
      .replace(/[\u0000-\u0020\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF<>'"]+/g, '');
    return /^(?:javascript|vbscript|data):/i.test(decoded);
  }

  function defangSchemesInLine(line) {
    let out = line.replace(SCHEME_COLON_RE, 'blocked-scheme:');
    if (out.includes('&')) {
      const decoded = decodeEntitiesBounded(out, 6);
      SCHEME_COLON_RE.lastIndex = 0;
      if (SCHEME_COLON_RE.test(decoded)) {
        out = decoded.replace(SCHEME_COLON_RE, 'blocked-scheme:');
      }
    }
    return out;
  }

  function defangMdText(line) {
    // 0. Escape user-supplied backslashes first so crafted backslashes cannot cancel subsequent escapes.
    let out = line.replace(/\\/g, '\\\\');
    // 1. Defang destinations inside Markdown images ![alt](dest) and links [label](dest), escaping destination parens.
    out = out.replace(/(!?)\[([^\]\n]*)\]\(([^()\n]*(?:\([^()\n]*\)[^()\n]*)*)\)/g, (_, bang, label, dest) => {
      const safeLabel = defangSchemesInLine(label.replace(/\t/g, ' '));
      const safeDest = isDangerousUri(dest) ? 'blocked-uri' : defangSchemesInLine(dest.replace(/\t/g, ' ').trim());
      return `${bang}[${safeLabel}]\\(${safeDest}\\)`;
    });
    // 2. Defang any remaining raw, tab/space-split, or entity-obfuscated dangerous URI schemes.
    out = defangSchemesInLine(out);
    // 3. Replace tabs with spaces, escape HTML angle brackets, and unconditionally escape Markdown image/link brackets.
    out = out
      .replace(/\t/g, ' ')
      .replace(/[<>]/g, (ch) => (ch === '<' ? '&lt;' : '&gt;'))
      .replace(/!(?=\[)/g, '\\!')
      .replace(/\[/g, '\\[')
      .replace(/\]/g, '\\]');
    return out;
  }

  function sanitizeMdHeading(value) {
    const singleLine = normalizeMdControls(value)
      .replace(/\n+/g, ' ')
      .trim();
    return defangMdText(singleLine)
      .replace(/ {2,}/g, ' ')
      .replace(/^(#+)/, '\\$1')
      .replace(/(#+)$/, (match) => `\\${match}`)
      .trim();
  }

  function sanitizeMdInline(value) {
    const normalized = normalizeMdControls(value);
    const lines = normalized.split('\n');
    return lines.map((rawLine, idx) => {
      const trimmed = rawLine.replace(/^[ \t]+|[ \t]+$/g, '');
      const escaped = defangMdText(trimmed)
        .replace(/^(=+|-+|\*+|_+)$/, '\\$1')
        .replace(/^(#{1,6}(?:\s|$)|>|[-*+](?:\s|$)|```|~~~|\|)/, '\\$1')
        .replace(/^(\d+)([.)])(?=\s|$)/, '$1\\$2');
      return idx === 0 ? escaped : (escaped ? `  ${escaped}` : '  ');
    }).join('\n');
  }

  function safeFence(value) {
    const matches = String(value || '').match(/`+/g);
    const maxLen = matches ? Math.max(...matches.map((m) => m.length)) : 0;
    return '`'.repeat(Math.max(4, maxLen + 1));
  }

  function exportMarkdown(state) {
    const lines = [
      '# 决策复查工作台导出',
      '',
      state.isSample
        ? '> 本数据包含合成示例；每条记录的来源单独标注，合成记录不得作为真实证据。'
        : '> 本机记录：内容由使用者录入，未验证真实性。',
      ''
    ];
    state.decisions.forEach((decision) => {
      lines.push(
        `## ${sanitizeMdHeading(decision.title)}`,
        '',
        `- 编号：${sanitizeMdInline(decision.id)}`,
        `- 来源：${decision.origin === 'synthetic' ? '合成示例' : '用户录入'}`,
        `- 问题：${sanitizeMdInline(decision.question)}`,
        `- 决策创建时间：${decision.createdAt}`
      );
      decision.forecastVersions.forEach((version, index) => {
        lines.push(
          '',
          `### 预测版本 ${index + 1}`,
          '',
          `- 写入时间：${version.createdAt}`,
          `- 事前概率：${version.probability}%`,
          `- 复查日期：${version.dueDate}`,
          `- 理由：${sanitizeMdInline(version.reasons)}`,
          `- 事前证据：${version.evidence ? sanitizeMdInline(version.evidence) : '未填写'}`
        );
      });
      if (decision.review) {
        lines.push(
          '',
          '### 实际结果',
          '',
          `- 实际结果：${decision.review.outcome === 1 ? '发生' : '未发生'}`,
          `- 自报复查日期：${decision.review.reviewedOn}`,
          `- 复查写入时间：${decision.review.reviewedAt}`,
          `- 复查结论：${sanitizeMdInline(decision.review.summary)}`,
          `- 偏差分类：${decision.review.bias}`,
          `- 下一次检验：${decision.review.nextTest ? sanitizeMdInline(decision.review.nextTest) : '未填写'}`
        );
      } else {
        lines.push('', '- 实际结果：尚未复查');
      }
      lines.push('');
    });
    if (state.legacyNotes.length) {
      lines.push(
        '## 旧版原文记录',
        '',
        `共 ${state.legacyNotes.length} 条。它们没有结构化概率或结果，因此不进入校准统计。`,
        ''
      );
      state.legacyNotes.forEach((note, index) => {
        const beforeText = note.before ? note.before.replace(/\r\n?/g, '\n') : '（空白）';
        const afterText = note.after ? note.after.replace(/\r\n?/g, '\n') : '（空白）';
        const beforeFence = safeFence(beforeText);
        const afterFence = safeFence(afterText);
        lines.push(
          `### 旧版原文 ${index + 1}（${sanitizeMdHeading(note.id)}）`,
          '',
          `- 导入时间：${note.importedAt}`,
          '',
          '#### 事前原文（before）',
          '',
          `${beforeFence}text`,
          beforeText,
          beforeFence,
          '',
          '#### 事后原文（after）',
          '',
          `${afterFence}text`,
          afterText,
          afterFence,
          ''
        );
      });
    }
    return lines.join('\n');
  }

  const api = {
    VERSION,
    STORAGE_KEY,
    SIM_STORAGE_KEY,
    DRAFT_KEY,
    THEME_KEY,
    TIME_ZONE_KEY,
    LEGACY_KEY,
    MAX_IMPORT_BYTES,
    PAGE_SIZE,
    BASELINE_BRIER,
    PRESET_TIME_ZONES,
    BIASES,
    CALIBRATION_BUCKETS,
    isValidTimeZone,
    defaultTimeZone,
    calendarDay,
    emptyState,
    validateState,
    createDecision,
    reviseForecast,
    resolveDecision,
    activeForecast,
    statusOf,
    filterDecisions,
    queryDecisions,
    calibration,
    calibrationDetails,
    parseBackup,
    parseLegacy,
    exportMarkdown
  };
  root.DecisionReviewCore = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
