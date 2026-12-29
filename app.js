'use strict';

(function start() {
  const core = globalThis.DecisionReviewCore;
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const byId = (id) => document.getElementById(id);

  const searchParams = new URLSearchParams(location.search);
  const todayParam = searchParams.get('today') || '';
  const parsedToday = new Date(`${todayParam}T00:00:00Z`);
  const validToday = /^\d{4}-\d{2}-\d{2}$/.test(todayParam) &&
    !Number.isNaN(parsedToday.valueOf()) &&
    parsedToday.toISOString().slice(0, 10) === todayParam;
  const isSimulationMode = validToday;

  const form = byId('decisionForm');
  const fieldIds = ['title', 'question', 'probability', 'dueDate', 'reasons', 'evidence'];
  const statusLabels = { open: '未到期', overdue: '到期未复查', resolved: '已复查' };
  const filterLabels = { all: '全部', overdue: '到期', open: '未到期', resolved: '已复查' };

  let state = core.emptyState();
  let filter = 'all';
  let searchQuery = '';
  let sortOrder = 'due-asc';
  let currentPage = 1;
  let editingId = null;
  let pending = null;
  let importRequest = 0;
  let storageFailed = false;
  let permissionDenied = false;
  let quarantinedRaw = null;
  let quarantineReason = '';
  let reviewInstanceSeq = 0;
  let isComposing = false;
  let selectedTimeZonePref = '';
  let reviewDrafts = {};

  function cleanError(message) {
    return String(message || '未知错误').trim().replace(/[。.]+\s*$/, '');
  }

  function isQuarantined() {
    return quarantinedRaw !== null;
  }

  function isSecurityStorageError(error) {
    if (!error) return false;
    return error.name === 'SecurityError' || /denied|security|permission/i.test(String(error.message || ''));
  }

  function safeStorageGet(storage, key) {
    try {
      return { ok: true, value: storage.getItem(key) };
    } catch (error) {
      if (isSecurityStorageError(error)) permissionDenied = true;
      return { ok: false, error, value: null };
    }
  }

  function safeStorageSet(storage, key, value) {
    try {
      storage.setItem(key, value);
      return { ok: true };
    } catch (error) {
      if (isSecurityStorageError(error)) permissionDenied = true;
      return { ok: false, error };
    }
  }

  function safeStorageRemove(storage, key) {
    try {
      storage.removeItem(key);
      return { ok: true };
    } catch (error) {
      if (isSecurityStorageError(error)) permissionDenied = true;
      return { ok: false, error };
    }
  }

  function el(tag, options = {}, children = []) {
    const node = document.createElement(tag);
    Object.entries(options).forEach(([key, value]) => {
      if (key === 'className') node.className = value;
      else if (key === 'text') node.textContent = value;
      else if (key.startsWith('data-') || key.startsWith('aria-') || key === 'role' || key === 'for') node.setAttribute(key, value);
      else node[key] = value;
    });
    children.forEach((child) => node.append(child));
    return node;
  }

  function svgEl(tag, attrs = {}, children = []) {
    const node = document.createElementNS(SVG_NS, tag);
    Object.entries(attrs).forEach(([key, value]) => node.setAttribute(key, String(value)));
    children.forEach((child) => node.append(child));
    return node;
  }

  function randomSuffix() {
    if (globalThis.crypto && crypto.getRandomValues) {
      return Array.from(crypto.getRandomValues(new Uint16Array(2))).map((n) => n.toString(16)).join('');
    }
    return Math.random().toString(16).slice(2, 10);
  }

  function getActiveTimeZone() {
    return selectedTimeZonePref && core.isValidTimeZone(selectedTimeZonePref)
      ? selectedTimeZonePref
      : core.defaultTimeZone();
  }

  function getToday() {
    return validToday ? todayParam : core.calendarDay(new Date().toISOString(), getActiveTimeZone());
  }

  function initTimeZoneControl() {
    const select = byId('timeZoneSelect');
    const saved = safeStorageGet(localStorage, core.TIME_ZONE_KEY);
    if (saved.ok && saved.value && core.isValidTimeZone(saved.value) && core.PRESET_TIME_ZONES.includes(saved.value)) {
      selectedTimeZonePref = saved.value;
    } else {
      selectedTimeZonePref = '';
    }
    select.replaceChildren();
    const browserTz = core.defaultTimeZone();
    select.append(el('option', { value: '', text: `浏览器本地 (${browserTz})` }));
    core.PRESET_TIME_ZONES.forEach((tz) => {
      const label = tz === 'Etc/GMT-8' ? 'UTC+8 (Etc/GMT-8)' : tz;
      select.append(el('option', { value: tz, text: label }));
    });
    select.value = selectedTimeZonePref;
    select.addEventListener('change', () => {
      selectedTimeZonePref = select.value;
      if (selectedTimeZonePref) safeStorageSet(localStorage, core.TIME_ZONE_KEY, selectedTimeZonePref);
      else safeStorageRemove(localStorage, core.TIME_ZONE_KEY);
      render();
    });
  }

  function applyTheme(pref, persistPref = true) {
    const normalized = pref === 'light' || pref === 'dark' || pref === 'system' ? pref : 'system';
    const prefersDark = Boolean(globalThis.matchMedia && globalThis.matchMedia('(prefers-color-scheme: dark)').matches);
    const resolved = normalized === 'dark' || (normalized === 'system' && prefersDark) ? 'dark' : 'light';
    const root = document.documentElement;
    root.classList.add('theme-switching');
    root.dataset.themePref = normalized;
    root.dataset.theme = resolved;
    void root.offsetHeight;
    root.classList.remove('theme-switching');
    document.querySelectorAll('[data-theme-choice]').forEach((button) => {
      button.setAttribute('aria-pressed', String(button.dataset.themeChoice === normalized));
    });
    if (persistPref) safeStorageSet(localStorage, core.THEME_KEY, normalized);
  }

  function initThemeControls() {
    const initialPref = document.documentElement.dataset.themePref || 'system';
    applyTheme(initialPref, false);
    document.querySelectorAll('[data-theme-choice]').forEach((button) => {
      button.addEventListener('click', () => applyTheme(button.dataset.themeChoice, true));
    });
    if (globalThis.matchMedia) {
      const mq = globalThis.matchMedia('(prefers-color-scheme: dark)');
      const onChange = () => {
        if ((document.documentElement.dataset.themePref || 'system') === 'system') applyTheme('system', false);
      };
      if (mq.addEventListener) mq.addEventListener('change', onChange);
      else if (mq.addListener) mq.addListener(onChange);
    }
  }

  function updateOfflineBadge() {
    const badge = byId('offlineBadge');
    const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
    badge.textContent = isOffline ? '当前离线 · 本机功能完全可用' : '离线优先 · 零外部请求';
  }

  function isMainFormDirty() {
    return editingId !== null || fieldIds.some((id) => byId(id).value.trim() !== '');
  }

  function isReviewObjectDirty(draft) {
    if (!draft) return false;
    return Boolean(
      (draft.outcome !== undefined && String(draft.outcome).trim() !== '') ||
      (draft.summary && draft.summary.trim() !== '') ||
      (draft.nextTest && draft.nextTest.trim() !== '') ||
      (draft.bias && draft.bias !== core.BIASES[0]) ||
      (draft.reviewedOn && draft.reviewedOn !== getToday())
    );
  }

  function syncOpenReviewFormsToMemory() {
    document.querySelectorAll('.review-form[data-decision-id]').forEach((reviewForm) => {
      const id = reviewForm.dataset.decisionId;
      const draft = {
        outcome: reviewForm.elements.outcome.value,
        reviewedOn: reviewForm.elements.reviewedOn.value,
        summary: reviewForm.elements.summary.value,
        bias: reviewForm.elements.bias.value,
        nextTest: reviewForm.elements.nextTest.value
      };
      if (isReviewObjectDirty(draft)) reviewDrafts[id] = draft;
      else delete reviewDrafts[id];
    });
  }

  function hasOpenDirtyReviewForm() {
    let dirty = false;
    document.querySelectorAll('.review-form[data-decision-id]').forEach((reviewForm) => {
      const draft = {
        outcome: reviewForm.elements.outcome.value,
        reviewedOn: reviewForm.elements.reviewedOn.value,
        summary: reviewForm.elements.summary.value,
        bias: reviewForm.elements.bias.value,
        nextTest: reviewForm.elements.nextTest.value
      };
      if (isReviewObjectDirty(draft)) dirty = true;
    });
    return dirty;
  }

  function hasDirtyReviewDraft() {
    syncOpenReviewFormsToMemory();
    return Object.values(reviewDrafts).some(isReviewObjectDirty);
  }

  function isDraftDirty() {
    return isMainFormDirty() || hasDirtyReviewDraft();
  }

  function hasUserData() {
    return state.decisions.length > 0 || state.legacyNotes.length > 0 || isDraftDirty();
  }

  function saveDraftsToSession() {
    syncOpenReviewFormsToMemory();
    const mainFields = Object.fromEntries(fieldIds.map((id) => [id, byId(id).value]));
    const mainDirty = isMainFormDirty();
    const cleanReviews = {};
    Object.entries(reviewDrafts).forEach(([id, draft]) => {
      if (isReviewObjectDirty(draft)) cleanReviews[id] = draft;
    });
    reviewDrafts = cleanReviews;
    if (!mainDirty && Object.keys(cleanReviews).length === 0) {
      safeStorageRemove(sessionStorage, core.DRAFT_KEY);
      return;
    }
    safeStorageSet(sessionStorage, core.DRAFT_KEY, JSON.stringify({
      main: mainDirty ? { editingId, fields: mainFields } : null,
      reviews: cleanReviews
    }));
  }

  function restoreDraftsFromSession() {
    const raw = safeStorageGet(sessionStorage, core.DRAFT_KEY);
    if (!raw.ok || !raw.value) return;
    try {
      const parsed = JSON.parse(raw.value);
      if (parsed && parsed.main && parsed.main.fields) {
        const targetEditing = parsed.main.editingId;
        if (targetEditing) {
          const item = state.decisions.find((candidate) => candidate.id === targetEditing && candidate.review === null);
          if (item) {
            editingId = item.id;
            byId('title').disabled = true;
            byId('question').disabled = true;
            byId('cancelEdit').hidden = false;
            byId('newTitle').textContent = '修订事前预测';
          } else {
            editingId = null;
          }
        }
        fieldIds.forEach((id) => {
          if (typeof parsed.main.fields[id] === 'string') byId(id).value = parsed.main.fields[id];
        });
      }
      if (parsed && parsed.reviews && typeof parsed.reviews === 'object') {
        const validIds = new Set(state.decisions.filter((d) => d.review === null).map((d) => d.id));
        const restored = {};
        Object.entries(parsed.reviews).forEach(([id, draft]) => {
          if (validIds.has(id) && isReviewObjectDirty(draft)) restored[id] = draft;
        });
        reviewDrafts = restored;
      }
    } catch (_) {
      safeStorageRemove(sessionStorage, core.DRAFT_KEY);
    }
  }

  function clearAllDrafts() {
    reviewDrafts = {};
    safeStorageRemove(sessionStorage, core.DRAFT_KEY);
  }

  function setStatus(message, failed = false) {
    byId('storageStatus').textContent = message;
    byId('storageStatus').classList.toggle('field-error', failed);
  }

  function updatePermissionNotice() {
    const notice = byId('permissionNotice');
    if (permissionDenied) {
      notice.textContent = '浏览器权限策略限制了本地存储写入（无权限）。已提交的当前内存记录仍可导出 JSON 备份，刷新页面前请先导出。';
      notice.hidden = false;
    } else if (storageFailed && !isQuarantined()) {
      notice.textContent = '本地存储写入失败（可能是存储空间已满或被禁用）。当前内存中的已提交记录仍可导出备份。';
      notice.hidden = false;
    } else {
      notice.hidden = true;
      notice.textContent = '';
    }
  }

  function persist(message = '已保存到此浏览器。') {
    if (isQuarantined()) {
      setStatus('当前处于只读隔离恢复模式，已阻止写入以保护原始数据。', true);
      return false;
    }
    const targetStorage = isSimulationMode ? sessionStorage : localStorage;
    const targetKey = isSimulationMode ? core.SIM_STORAGE_KEY : core.STORAGE_KEY;
    const res = safeStorageSet(targetStorage, targetKey, JSON.stringify(state));
    if (res.ok) {
      storageFailed = false;
      permissionDenied = false;
      setStatus(isSimulationMode ? `${message}（仅保存在模拟日期会话沙盒，真实账本未改动）` : message);
      updatePermissionNotice();
      updateExportState();
      return true;
    }
    storageFailed = true;
    setStatus(
      permissionDenied
        ? '无权限写入本地存储。已提交的当前内存记录仍可导出；表单草稿必须先保存或取消，刷新页面可能丢失本次改动。'
        : '本地保存失败。已提交的当前内存记录仍可导出；表单草稿必须先保存或取消，刷新页面可能丢失本次改动。',
      true
    );
    updatePermissionNotice();
    updateExportState();
    return false;
  }

  function enterQuarantine(rawText, reason) {
    quarantinedRaw = rawText;
    quarantineReason = cleanError(reason);
    state = core.emptyState();
    editingId = null;
    storageFailed = true;
    setStatus(`已进入只读隔离恢复模式：${quarantineReason}。原始数据未被覆盖。`, true);
    renderQuarantinePanel();
  }

  function exitQuarantine() {
    quarantinedRaw = null;
    quarantineReason = '';
    storageFailed = false;
    byId('quarantinePanel').hidden = true;
    byId('quarantineResetBox').hidden = true;
  }

  function renderQuarantinePanel() {
    const panel = byId('quarantinePanel');
    if (!isQuarantined()) {
      panel.hidden = true;
      return;
    }
    panel.hidden = false;
    byId('quarantineReason').textContent = `校验失败原因：${quarantineReason}。`;
    byId('quarantineRemoveToday').hidden = !todayParam;
    byId('quarantineResetWarning').textContent = isSimulationMode
      ? '确认后将在当前模拟会话沙盒中从空白开始，真实浏览器 localStorage 中的原始数据不会被删除。'
      : '建议先导出原始未解析备份。二次确认后将清除本应用损坏的本地存储键并从空白账本开始（此操作不可撤销）。';
    byId('quarantineResetConfirm').textContent = isSimulationMode
      ? '二次确认：在模拟沙盒中从空白开始'
      : '二次确认：清除损坏数据并重置';
  }

  function load() {
    exitQuarantine();
    permissionDenied = false;
    const now = new Date().toISOString();
    const today = getToday();
    const tz = getActiveTimeZone();

    if (isSimulationMode) {
      const simRead = safeStorageGet(sessionStorage, core.SIM_STORAGE_KEY);
      if (simRead.ok && simRead.value !== null) {
        const parsed = core.parseBackup(simRead.value, today, now, tz);
        if (!parsed.ok) {
          enterQuarantine(simRead.value, parsed.error);
        } else {
          state = parsed.value;
          setStatus('已恢复当前模拟日期沙盒中的记录（真实账本保持隔离）。');
        }
      } else {
        const realRead = safeStorageGet(localStorage, core.STORAGE_KEY);
        if (realRead.ok && realRead.value !== null) {
          const parsed = core.parseBackup(realRead.value, today, now, tz);
          if (!parsed.ok) {
            enterQuarantine(realRead.value, parsed.error);
          } else {
            state = parsed.value;
            setStatus('已按只读快照载入本机记录到模拟日期沙盒；后续写入不会修改真实账本。');
          }
        } else {
          state = core.emptyState();
          setStatus('模拟日期沙盒已就绪（尚无记录，写入不影响真实账本）。');
        }
      }
    } else {
      const read = safeStorageGet(localStorage, core.STORAGE_KEY);
      if (!read.ok) {
        storageFailed = true;
        state = core.emptyState();
        setStatus(`无法读取本地存储：${cleanError(read.error && read.error.message)}。当前从空白内存状态开始。`, true);
      } else if (read.value !== null) {
        const parsed = core.parseBackup(read.value, today, now, tz);
        if (!parsed.ok) {
          enterQuarantine(read.value, parsed.error);
        } else {
          state = parsed.value;
          setStatus('已恢复此浏览器保存的记录。');
        }
      } else {
        state = core.emptyState();
        setStatus('尚无本机记录。');
      }
    }

    if (!isQuarantined()) restoreDraftsFromSession();
    detectLegacy();
    updatePermissionNotice();
    render();
  }

  function detectLegacy() {
    const read = safeStorageGet(localStorage, core.LEGACY_KEY);
    if (!read.ok || !read.value) {
      byId('legacyPanel').hidden = true;
      return;
    }
    const parsed = core.parseLegacy(read.value, new Date().toISOString(), randomSuffix());
    byId('legacyPanel').hidden = !(parsed && parsed.ok);
    if (parsed && parsed.ok) byId('legacyPanel').dataset.note = JSON.stringify(parsed.value);
  }

  function updateExportState() {
    const quarantined = isQuarantined();
    const dirty = isDraftDirty();
    const blocked = quarantined || dirty;
    byId('exportJson').disabled = blocked;
    byId('exportMarkdown').disabled = blocked;
    byId('submitDecision').disabled = quarantined;
    byId('loadSample').disabled = quarantined;
    byId('importTrigger').disabled = quarantined;
    byId('clearAll').disabled = quarantined;

    const hint = byId('exportHint');
    if (quarantined) {
      byId('exportJson').title = '隔离模式下请使用上方“导出原始未解析备份”。';
      byId('exportMarkdown').title = '隔离模式下常规导出已暂停。';
      hint.textContent = '当前处于只读隔离恢复模式：常规写入与导出已暂停，请先在上方隔离恢复面板导出原始数据或恢复。';
      hint.hidden = false;
    } else if (dirty) {
      byId('exportJson').title = '请先保存或取消未保存草稿。';
      byId('exportMarkdown').title = '请先保存或取消未保存草稿。';
      hint.textContent = '检测到未保存的表单或复查草稿，导出按钮已禁用；请先保存或取消草稿后再导出，避免草稿遗漏。';
      hint.hidden = false;
    } else {
      byId('exportJson').title = '';
      byId('exportMarkdown').title = '';
      hint.hidden = true;
      hint.textContent = '';
    }

    byId('draftBadge').hidden = !dirty || quarantined;
    byId('exportJson').textContent = storageFailed && !quarantined
      ? '导出已提交的当前内存记录 JSON'
      : '导出全部数据 JSON';
  }

  function renderMetrics() {
    const today = getToday();
    const overdue = state.decisions.filter((item) => core.statusOf(item, today) === 'overdue').length;
    const resolved = state.decisions.filter((item) => item.review).length;
    const stats = core.calibration(state.decisions, 'user');
    byId('totalMetric').textContent = String(state.decisions.length);
    byId('dueMetric').textContent = String(overdue);
    byId('resolvedMetric').textContent = String(resolved);
    byId('brierMetric').textContent = stats.brier === null ? '—' : stats.brier.toFixed(3);
    byId('brierHelp').textContent = stats.count
      ? `分母：${stats.count} 条已复查的用户记录；合成示例排除；使用最后事前预测版本`
      : '无已复查的用户记录；合成示例不进入统计';
  }

  function renderCalibrationDashboard() {
    const details = core.calibrationDetails(state.decisions, 'user');
    const emptyNode = byId('calibrationEmpty');
    const contentNode = byId('calibrationContent');
    if (details.count === 0) {
      emptyNode.hidden = false;
      contentNode.hidden = true;
      return;
    }
    emptyNode.hidden = true;
    contentNode.hidden = false;

    // 1. Brier vs 0.250 Random Baseline (BSS)
    const brierCard = byId('brierBaselineCard');
    brierCard.replaceChildren();
    const bssPct = details.brierSkillScore * 100;
    const bssSign = bssPct >= 0 ? '+' : '';
    const clampedBrier = Math.min(0.5, Math.max(0, details.brier));
    const markerX = (clampedBrier / 0.5) * 260 + 20;
    const refX = (details.baselineBrier / 0.5) * 260 + 20;
    const gaugeSvg = svgEl('svg', {
      class: 'cal-svg',
      viewBox: '0 0 300 58',
      role: 'img',
      'aria-label': `Brier 分数 ${details.brier.toFixed(3)}，对比 0.250 随机基线`
    }, [
      svgEl('rect', { x: 20, y: 20, width: 260, height: 10, rx: 5, fill: 'var(--color-border)' }),
      svgEl('rect', { x: 20, y: 20, width: Math.max(4, markerX - 20), height: 10, rx: 5, fill: 'var(--color-chart-line)' }),
      svgEl('line', { x1: refX, y1: 12, x2: refX, y2: 38, stroke: 'var(--color-warning)', 'stroke-width': 2, 'stroke-dasharray': '3 2' }),
      svgEl('circle', { cx: markerX, cy: 25, r: 6, fill: 'var(--color-panel)', stroke: 'var(--color-chart-line)', 'stroke-width': 3 }),
      svgEl('text', { x: 20, y: 52, fill: 'var(--color-muted)', 'font-size': 11 }, ['0.00 完美']),
      svgEl('text', { x: refX, y: 52, fill: 'var(--color-warning)', 'font-size': 11, 'text-anchor': 'middle' }, ['0.250 随机基线']),
      svgEl('text', { x: 280, y: 52, fill: 'var(--color-muted)', 'font-size': 11, 'text-anchor': 'end' }, ['0.50+'])
    ]);
    brierCard.append(
      el('h3', { text: 'Brier 分数 vs 0.250 随机基线' }),
      el('div', { className: 'cal-kpi-row' }, [
        el('span', { className: 'cal-kpi', text: details.brier.toFixed(3) }),
        el('span', { className: 'cal-sub', text: `Brier Skill Score (BSS)：${bssSign}${bssPct.toFixed(1)}%` })
      ]),
      el('p', {
        className: 'cal-sub',
        text: details.brier < details.baselineBrier
          ? `优于 50% 盲猜基线（0.250），误差降低 ${(details.baselineBrier - details.brier).toFixed(3)}。`
          : details.brier === details.baselineBrier
            ? '与 50% 盲猜基线（0.250）持平。'
            : `高于 0.250 随机基线 ${(details.brier - details.baselineBrier).toFixed(3)}，建议重点检查高置信度错题。`
      }),
      gaugeSvg
    );
    if (details.count < 10) {
      brierCard.append(el('small', { text: `提示：当前仅 ${details.count} 条已复查用户记录，样本量较小，建议累积 ≥ 10 条后再做趋势判断。` }));
    }

    // 2. Average Probability vs Actual Outcome Rate
    const ratesCard = byId('calibrationRatesCard');
    ratesCard.replaceChildren();
    const avgPct = details.averageProbability * 100;
    const outPct = details.outcomeRate * 100;
    const gap = avgPct - outPct;
    const gapText = Math.abs(gap) < 0.05
      ? '平均预测与实际发生率几乎持平。'
      : gap > 0
        ? `平均预测高于实际发生率 +${gap.toFixed(1)} 个百分点（略偏乐观）。`
        : `平均预测低于实际发生率 ${gap.toFixed(1)} 个百分点（略偏保守）。`;
    ratesCard.append(
      el('h3', { text: '平均预测概率 vs 实际发生率' }),
      el('p', { className: 'cal-sub', text: gapText }),
      el('div', { className: 'cal-bar-group' }, [
        el('div', { className: 'cal-bar-row' }, [
          el('div', { className: 'cal-bar-meta' }, [el('span', { text: '平均事前预测概率' }), el('strong', { text: `${avgPct.toFixed(1)}%` })]),
          el('div', { className: 'cal-bar-track' }, [el('div', { className: 'cal-bar-fill', style: `width: ${Math.min(100, Math.max(0, avgPct))}%` })])
        ]),
        el('div', { className: 'cal-bar-row' }, [
          el('div', { className: 'cal-bar-meta' }, [el('span', { text: '实际发生率' }), el('strong', { text: `${outPct.toFixed(1)}%` })]),
          el('div', { className: 'cal-bar-track' }, [el('div', { className: 'cal-bar-fill cal-bar-fill-secondary', style: `width: ${Math.min(100, Math.max(0, outPct))}%` })])
        ])
      ]),
      el('small', { text: `口径：${details.count} 条已复查的用户真实记录（origin=user）。` })
    );

    // 3. Probability Bucket Table + Inline SVG Calibration Plot
    const bucketsCard = byId('calibrationBucketsCard');
    bucketsCard.replaceChildren();
    const tbody = el('tbody');
    const plotPoints = [];
    details.buckets.forEach((bucket) => {
      const avgLabel = bucket.averageProbability === null ? '—' : `${(bucket.averageProbability * 100).toFixed(1)}%`;
      const outLabel = bucket.outcomeRate === null ? '—' : `${(bucket.outcomeRate * 100).toFixed(1)}%`;
      tbody.append(el('tr', {}, [
        el('td', { text: bucket.label }),
        el('td', { text: String(bucket.count) }),
        el('td', { text: avgLabel }),
        el('td', { text: outLabel })
      ]));
      if (bucket.count > 0) {
        plotPoints.push({
          x: 34 + bucket.averageProbability * 150,
          y: 136 - bucket.outcomeRate * 116,
          count: bucket.count
        });
      }
    });
    const table = el('table', { className: 'cal-table' }, [
      el('thead', {}, [
        el('tr', {}, [
          el('th', { text: '概率分桶' }),
          el('th', { text: '条数' }),
          el('th', { text: '平均预测' }),
          el('th', { text: '实际发生率' })
        ])
      ]),
      tbody
    ]);
    const svgChildren = [
      svgEl('rect', { x: 34, y: 20, width: 150, height: 116, fill: 'var(--color-panel)', stroke: 'var(--color-border)' }),
      svgEl('line', { x1: 34, y1: 136, x2: 184, y2: 20, stroke: 'var(--color-chart-ref)', 'stroke-width': 1.5, 'stroke-dasharray': '4 3' }),
      svgEl('text', { x: 109, y: 154, fill: 'var(--color-muted)', 'font-size': 10, 'text-anchor': 'middle' }, ['预测概率 (0% → 100%)']),
      svgEl('text', { x: 12, y: 78, fill: 'var(--color-muted)', 'font-size': 10, 'text-anchor': 'middle', transform: 'rotate(-90 12 78)' }, ['实际发生'])
    ];
    if (plotPoints.length > 1) {
      svgChildren.push(svgEl('polyline', {
        fill: 'none',
        stroke: 'var(--color-chart-line)',
        'stroke-width': 2,
        points: plotPoints.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')
      }));
    }
    plotPoints.forEach((p) => {
      svgChildren.push(svgEl('circle', {
        cx: p.x.toFixed(1),
        cy: p.y.toFixed(1),
        r: Math.min(8, 3.5 + Math.sqrt(p.count)),
        fill: 'var(--color-chart-line)',
        stroke: 'var(--color-panel)',
        'stroke-width': 1.5
      }));
    });
    const calPlot = svgEl('svg', {
      className: 'cal-svg',
      viewBox: '0 0 200 162',
      role: 'img',
      'aria-label': '概率分桶校准散点图，虚线代表完美校准对角线'
    }, svgChildren);

    bucketsCard.append(
      el('h3', { text: '概率分桶校准表' }),
      el('div', { className: 'cal-bucket-layout' }, [
        el('div', { className: 'cal-table-wrap' }, [table]),
        calPlot
      ])
    );

    // 4. Top Bias Categories
    const biasCard = byId('calibrationBiasCard');
    biasCard.replaceChildren();
    const biasList = el('div', { className: 'cal-bar-group' });
    const topBiases = details.biasBreakdown.slice(0, 6);
    const maxBias = topBiases.length ? topBiases[0].count : 1;
    topBiases.forEach((entry) => {
      const share = (entry.count / details.count) * 100;
      const barWidth = (entry.count / maxBias) * 100;
      biasList.append(el('div', { className: 'cal-bar-row' }, [
        el('div', { className: 'cal-bar-meta' }, [
          el('span', { text: entry.bias }),
          el('strong', { text: `${entry.count} 条（${share.toFixed(0)}%）` })
        ]),
        el('div', { className: 'cal-bar-track' }, [
          el('div', { className: 'cal-bar-fill cal-bar-fill-secondary', style: `width: ${barWidth.toFixed(1)}%` })
        ])
      ]));
    });
    biasCard.append(
      el('h3', { text: '主要偏差分类分布（仅用户真实记录）' }),
      biasList
    );
  }

  function renderVersionHistory(item) {
    const details = el('details', { className: 'version-history' });
    details.append(el('summary', {
      text: `预测版本历史（共 ${item.forecastVersions.length} 个版本，旧版本不可覆盖）`
    }));
    const list = el('ol', { className: 'version-list' });
    item.forecastVersions.forEach((version, idx) => {
      const meta = el('div', { className: 'version-meta' }, [
        el('strong', { text: `v${idx + 1}` }),
        el('span', { text: `${version.probability}%` }),
        el('span', { text: `复查日 ${version.dueDate}` }),
        el('small', { text: version.createdAt })
      ]);
      if (idx > 0) {
        const delta = version.probability - item.forecastVersions[idx - 1].probability;
        const label = delta === 0 ? '概率不变 (0%)' : `较上版 ${delta > 0 ? '+' : ''}${delta}%`;
        meta.append(el('span', { className: 'delta-pill', text: label }));
      }
      const li = el('li', { className: 'version-item' }, [
        meta,
        el('div', { text: `理由：${version.reasons}` }),
        el('div', { text: `事前证据：${version.evidence || '未填写'}` })
      ]);
      list.append(li);
    });
    details.append(list);
    return details;
  }

  function renderDecision(item) {
    const today = getToday();
    const forecast = core.activeForecast(item);
    const status = core.statusOf(item, today);
    const card = el('article', { className: 'decision-card', 'data-decision-id': item.id });
    const heading = el('div', {}, [el('h3', { text: item.title }), el('p', { text: item.question })]);
    const badge = el('strong', { className: `status-pill status-${status}`, text: statusLabels[status] });
    card.append(el('header', {}, [heading, badge]));

    const dl = el('dl');
    [
      ['编号', item.id],
      ['来源', item.origin === 'synthetic' ? '合成示例（不进入真实校准）' : '用户录入'],
      ['事前概率', `${forecast.probability}%`],
      ['复查日期', forecast.dueDate],
      ['预测版本', `${item.forecastVersions.length} 个（旧版本保留）`],
      ['当时理由', forecast.reasons],
      ['事前证据', forecast.evidence || '未填写']
    ].forEach(([term, description]) => dl.append(el('dt', { text: term }), el('dd', { text: description })));

    if (item.review) {
      dl.append(
        el('dt', { text: '实际结果' }), el('dd', { text: item.review.outcome === 1 ? '发生' : '未发生' }),
        el('dt', { text: '自报复查日期' }), el('dd', { text: item.review.reviewedOn }),
        el('dt', { text: '复查写入时间' }), el('dd', { text: item.review.reviewedAt }),
        el('dt', { text: '复查结论' }), el('dd', { text: item.review.summary }),
        el('dt', { text: '偏差分类' }), el('dd', { text: item.review.bias }),
        el('dt', { text: '下一次检验' }), el('dd', { text: item.review.nextTest || '未填写' })
      );
    }
    card.append(dl);
    card.append(renderVersionHistory(item));

    const buttons = el('div', { className: 'button-row' });
    if (!item.review) {
      const revise = el('button', { type: 'button', className: 'button-secondary', text: '修订事前预测' });
      revise.disabled = isQuarantined();
      revise.addEventListener('click', () => beginRevision(item));
      const hasDraft = isReviewObjectDirty(reviewDrafts[item.id]);
      const review = el('button', { type: 'button', text: hasDraft ? '继续填写复查草稿' : '追加实际结果' });
      review.disabled = isQuarantined();
      review.addEventListener('click', () => openReview(card, item));
      buttons.append(revise, review);
    }
    const remove = el('button', { type: 'button', className: 'button-danger', text: '删除这条决策' });
    remove.disabled = isQuarantined();
    remove.addEventListener('click', () => showDeleteConfirm(card, item));
    buttons.append(remove);
    card.append(buttons);
    return card;
  }

  function updateFilterCounts() {
    const today = getToday();
    const counts = { all: state.decisions.length, overdue: 0, open: 0, resolved: 0 };
    state.decisions.forEach((item) => {
      counts[core.statusOf(item, today)] += 1;
    });
    document.querySelectorAll('[data-filter]').forEach((button) => {
      const key = button.dataset.filter;
      button.textContent = `${filterLabels[key]} (${counts[key]})`;
      button.setAttribute('aria-pressed', String(key === filter));
    });
  }

  function renderList() {
    const today = getToday();
    const list = byId('decisionList');
    list.setAttribute('aria-busy', 'true');
    list.replaceChildren();

    const filtered = core.queryDecisions(state.decisions, {
      filter,
      search: searchQuery,
      sort: sortOrder,
      today
    });

    const totalPages = Math.max(1, Math.ceil(filtered.length / core.PAGE_SIZE));
    if (currentPage > totalPages) currentPage = totalPages;
    if (currentPage < 1) currentPage = 1;
    const startIdx = (currentPage - 1) * core.PAGE_SIZE;
    const pageItems = filtered.slice(startIdx, startIdx + core.PAGE_SIZE);

    pageItems.forEach((item) => list.append(renderDecision(item)));
    list.setAttribute('aria-busy', 'false');

    const paginationBar = byId('paginationBar');
    if (filtered.length > core.PAGE_SIZE) {
      paginationBar.hidden = false;
      byId('prevPage').disabled = currentPage <= 1;
      byId('nextPage').disabled = currentPage >= totalPages;
      byId('pageInfo').textContent = `第 ${currentPage} / ${totalPages} 页 · 本页显示 ${startIdx + 1}–${startIdx + pageItems.length} 条（共 ${filtered.length} 条匹配）`;
    } else {
      paginationBar.hidden = true;
    }

    const emptyState = byId('emptyState');
    const emptyTitle = byId('emptyStateTitle');
    const emptyDesc = byId('emptyStateDesc');
    const emptyActions = byId('emptyStateActions');
    if (filtered.length > 0) {
      emptyState.hidden = true;
    } else {
      emptyState.hidden = false;
      if (state.decisions.length === 0) {
        emptyTitle.textContent = '还没有决策记录';
        emptyDesc.textContent = '先在左侧写下一条可检验问题、概率和复查日期。也可以载入合成示例查看完整流程。';
        emptyActions.hidden = true;
      } else {
        emptyTitle.textContent = '没有符合当前筛选或搜索条件的记录';
        emptyDesc.textContent = `当前筛选为“${filterLabels[filter]}”${searchQuery.trim() ? `，关键词为“${searchQuery.trim()}”` : ''}。你可以一键清除条件查看全部 ${state.decisions.length} 条记录。`;
        emptyActions.hidden = false;
      }
    }

    byId('clearSearch').hidden = searchQuery.length === 0;
    byId('queueSummary').textContent = filtered.length === state.decisions.length
      ? `当前显示 ${pageItems.length} 条；共 ${state.decisions.length} 条。`
      : `筛选匹配 ${filtered.length} 条（本页显示 ${pageItems.length} 条）；总计 ${state.decisions.length} 条。`;
    updateFilterCounts();
  }

  function renderLegacy() {
    const list = byId('legacyList');
    list.replaceChildren();
    state.legacyNotes.forEach((note) => {
      list.append(el('article', { className: 'legacy-note' }, [
        el('h3', { text: `旧版原文 · ${note.importedAt.slice(0, 10)}` }),
        el('strong', { text: '事前原文' }),
        el('pre', { text: note.before || '空白' }),
        el('strong', { text: '事后原文' }),
        el('pre', { text: note.after || '空白' })
      ]));
    });
  }

  function render() {
    const openIds = new Set(state.decisions.filter((item) => item.review === null).map((item) => item.id));
    Object.keys(reviewDrafts).forEach((id) => {
      if (!openIds.has(id)) delete reviewDrafts[id];
    });
    const today = getToday();
    const tz = getActiveTimeZone();
    byId('todayBadge').textContent = validToday
      ? `基准日 ${today}（由地址参数固定 · 时区 ${tz}）`
      : `基准日 ${today} · 时区 ${tz}`;
    byId('simBadge').hidden = !isSimulationMode;
    byId('sampleBadge').hidden = !state.isSample;
    renderQuarantinePanel();
    renderMetrics();
    renderCalibrationDashboard();
    renderList();
    renderLegacy();
    updateExportState();
  }

  function clearErrors() {
    byId('formError').textContent = '';
    fieldIds.forEach((id) => {
      byId(id).setAttribute('aria-invalid', 'false');
      byId(`${id}Error`).textContent = '';
    });
  }

  function showFormError(id, message) {
    if (!id) {
      byId('formError').textContent = message;
      return;
    }
    byId(id).setAttribute('aria-invalid', 'true');
    byId(`${id}Error`).textContent = message;
  }

  function formInput() {
    return Object.fromEntries(fieldIds.map((id) => [id, byId(id).value]));
  }

  function resetForm() {
    form.reset();
    editingId = null;
    byId('cancelEdit').hidden = true;
    byId('newTitle').textContent = '记录事前预测';
    byId('title').disabled = false;
    byId('question').disabled = false;
    clearErrors();
    saveDraftsToSession();
    updateExportState();
  }

  function validateAndFocus(result) {
    if (result.ok) return true;
    const message = result.error;
    let target = null;
    if (message.includes('概率')) target = 'probability';
    else if (message.includes('日期')) target = 'dueDate';
    else if (message.includes('标题')) target = 'title';
    else if (message.includes('问题')) target = 'question';
    else if (message.includes('理由')) target = 'reasons';
    else if (message.includes('证据')) target = 'evidence';

    if (target) {
      showFormError(target, message);
      byId(target).focus();
    } else {
      showFormError(null, message);
      byId('submitDecision').focus();
    }
    return false;
  }

  function beginRevision(item) {
    if (isQuarantined()) return;
    const forecast = core.activeForecast(item);
    editingId = item.id;
    clearErrors();
    byId('title').value = item.title;
    byId('question').value = item.question;
    byId('probability').value = forecast.probability;
    byId('dueDate').value = forecast.dueDate;
    byId('reasons').value = forecast.reasons;
    byId('evidence').value = forecast.evidence;
    byId('title').disabled = true;
    byId('question').disabled = true;
    byId('cancelEdit').hidden = false;
    byId('newTitle').textContent = '修订事前预测';
    byId('probability').focus();
    saveDraftsToSession();
    updateExportState();
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    clearErrors();
    if (isQuarantined()) {
      showFormError(null, '当前处于只读隔离恢复模式，无法保存新记录。');
      return;
    }
    const input = formInput();
    const now = new Date().toISOString();
    const tz = getActiveTimeZone();
    if (editingId) {
      const index = state.decisions.findIndex((item) => item.id === editingId);
      if (index === -1) {
        editingId = null;
        byId('cancelEdit').hidden = true;
        byId('newTitle').textContent = '记录事前预测';
        byId('title').disabled = false;
        byId('question').disabled = false;
        showFormError(null, '正在修订的决策记录已不存在，已切换为新建模式。请核对内容后重新提交。');
        saveDraftsToSession();
        updateExportState();
        return;
      }
      if (state.decisions[index].review !== null) {
        resetForm();
        showFormError(null, '该决策已记录实际结果，不能再修改事前预测，已退出修订模式。');
        return;
      }
      const result = core.reviseForecast(state.decisions[index], input, now, tz);
      if (!validateAndFocus(result)) return;
      state.decisions[index] = result.value;
    } else {
      const result = core.createDecision(input, now, randomSuffix(), tz);
      if (!validateAndFocus(result)) return;
      state.decisions.unshift(result.value);
    }
    state.isSample = state.decisions.some((item) => item.origin === 'synthetic');
    resetForm();
    persist('事前预测已保存。');
    render();
  });

  form.addEventListener('keydown', (event) => {
    if (event.isComposing || event.keyCode === 229 || isComposing) return;
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      if (typeof form.requestSubmit === 'function') form.requestSubmit();
      else form.dispatchEvent(new Event('submit', { cancelable: true }));
    } else if (event.key === 'Escape' && editingId !== null) {
      event.preventDefault();
      resetForm();
    }
  });

  fieldIds.forEach((id) => {
    byId(id).addEventListener('input', () => {
      saveDraftsToSession();
      updateExportState();
    });
  });
  byId('cancelEdit').addEventListener('click', resetForm);

  function mapReviewErrorField(message) {
    if (message.includes('实际结果')) return 'outcome';
    if (message.includes('复查日期') || message.includes('日历日') || message.includes('基准日')) return 'reviewedOn';
    if (message.includes('复查结论')) return 'summary';
    if (message.includes('偏差分类')) return 'bias';
    if (message.includes('下一次检验')) return 'nextTest';
    return 'outcome';
  }

  function openReview(card, item) {
    if (isQuarantined()) return;
    card.querySelector('.review-form')?.remove();
    const fragment = byId('reviewTemplate').content.cloneNode(true);
    const reviewForm = fragment.querySelector('form');
    reviewForm.dataset.decisionId = item.id;

    const uid = `rev-${++reviewInstanceSeq}-${item.id.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    const errorNode = reviewForm.querySelector('[data-error]');
    const errorId = `${uid}-error`;
    errorNode.id = errorId;

    const fieldNames = ['outcome', 'reviewedOn', 'summary', 'bias', 'nextTest'];
    fieldNames.forEach((name) => {
      const field = reviewForm.querySelector(`[data-field="${name}"]`);
      const label = reviewForm.querySelector(`label[data-for="${name}"]`);
      const fieldId = `${uid}-${name}`;
      if (field) field.id = fieldId;
      if (label) label.setAttribute('for', fieldId);
    });

    const bias = reviewForm.elements.bias;
    core.BIASES.forEach((value) => bias.append(el('option', { value, text: value })));

    const savedDraft = reviewDrafts[item.id];
    reviewForm.elements.outcome.value = savedDraft && savedDraft.outcome !== undefined ? savedDraft.outcome : '';
    reviewForm.elements.reviewedOn.value = savedDraft && savedDraft.reviewedOn ? savedDraft.reviewedOn : getToday();
    reviewForm.elements.summary.value = savedDraft && savedDraft.summary ? savedDraft.summary : '';
    reviewForm.elements.bias.value = savedDraft && core.BIASES.includes(savedDraft.bias) ? savedDraft.bias : core.BIASES[0];
    reviewForm.elements.nextTest.value = savedDraft && savedDraft.nextTest ? savedDraft.nextTest : '';

    const clearReviewInvalid = () => {
      errorNode.textContent = '';
      fieldNames.forEach((name) => {
        const field = reviewForm.elements[name];
        field.setAttribute('aria-invalid', 'false');
        field.removeAttribute('aria-describedby');
      });
    };

    const onReviewInput = () => {
      saveDraftsToSession();
      updateExportState();
    };
    fieldNames.forEach((name) => {
      reviewForm.elements[name].addEventListener('input', onReviewInput);
      reviewForm.elements[name].addEventListener('change', onReviewInput);
    });

    reviewForm.addEventListener('submit', (event) => {
      event.preventDefault();
      clearReviewInvalid();
      if (isQuarantined()) {
        errorNode.textContent = '当前处于只读隔离恢复模式，无法保存结果。';
        return;
      }
      const data = Object.fromEntries(new FormData(reviewForm));
      const result = core.resolveDecision(item, data, getToday(), new Date().toISOString(), getActiveTimeZone());
      if (!result.ok) {
        const targetName = mapReviewErrorField(result.error);
        const targetField = reviewForm.elements[targetName] || reviewForm.elements.outcome;
        errorNode.textContent = result.error;
        targetField.setAttribute('aria-invalid', 'true');
        targetField.setAttribute('aria-describedby', errorId);
        targetField.focus();
        return;
      }
      const index = state.decisions.findIndex((candidate) => candidate.id === item.id);
      if (index === -1) {
        errorNode.textContent = '该决策记录已不存在，无法保存结果。';
        return;
      }
      state.decisions[index] = result.value;
      reviewForm.remove();
      delete reviewDrafts[item.id];
      if (editingId === item.id) resetForm();
      else saveDraftsToSession();
      state.isSample = state.decisions.some((candidate) => candidate.origin === 'synthetic');
      persist('实际结果已追加。');
      render();
    });

    const cancelReview = () => {
      delete reviewDrafts[item.id];
      reviewForm.remove();
      saveDraftsToSession();
      updateExportState();
      const reviewBtn = card.querySelector('.button-row button:not(.button-secondary):not(.button-danger)');
      if (reviewBtn) reviewBtn.focus();
    };

    reviewForm.addEventListener('keydown', (event) => {
      if (event.isComposing || event.keyCode === 229 || isComposing) return;
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
        event.preventDefault();
        if (typeof reviewForm.requestSubmit === 'function') reviewForm.requestSubmit();
        else reviewForm.dispatchEvent(new Event('submit', { cancelable: true }));
      } else if (event.key === 'Escape') {
        event.preventDefault();
        cancelReview();
      }
    });

    reviewForm.querySelector('[data-cancel-review]').addEventListener('click', cancelReview);
    card.append(fragment);
    reviewForm.elements.outcome.focus();
    updateExportState();
  }

  function showDeleteConfirm(card, item) {
    if (isQuarantined()) return;
    card.querySelector('.confirm-box')?.remove();
    const box = el('div', { className: 'confirm-box' }, [
      el('p', { text: `将删除“${item.title}”以及全部预测版本和实际结果。此操作只在点击确认后发生。` })
    ]);
    const confirm = el('button', { type: 'button', className: 'button-danger', text: '确认删除这条决策' });
    const cancel = el('button', { type: 'button', className: 'button-secondary', text: '取消删除' });
    confirm.addEventListener('click', () => {
      state.decisions = state.decisions.filter((candidate) => candidate.id !== item.id);
      delete reviewDrafts[item.id];
      if (editingId === item.id) resetForm();
      else saveDraftsToSession();
      state.isSample = state.decisions.some((candidate) => candidate.origin === 'synthetic');
      persist('决策已删除。');
      render();
    });
    cancel.addEventListener('click', () => {
      box.remove();
      card.querySelector('.button-danger')?.focus();
    });
    box.append(el('div', { className: 'button-row' }, [confirm, cancel]));
    card.append(box);
    confirm.focus();
  }

  function runWithReviewDraftGuard(actionLabel, apply) {
    if (hasOpenDirtyReviewForm()) {
      saveDraftsToSession();
      requestAction(
        'view-change',
        `当前有未保存的复查草稿，${actionLabel}将收起展开的复查表单（草稿已自动暂存到当前会话，重新打开该记录可继续填写）。是否继续？`,
        apply,
        '确认切换视图'
      );
      return;
    }
    apply();
  }

  document.querySelectorAll('[data-filter]').forEach((button) => {
    button.addEventListener('click', () => {
      const nextFilter = button.dataset.filter;
      if (nextFilter === filter) return;
      runWithReviewDraftGuard('切换筛选', () => {
        filter = nextFilter;
        currentPage = 1;
        renderList();
      });
    });
  });

  const searchInput = byId('searchInput');
  const applySearch = () => {
    const nextSearch = searchInput.value;
    if (nextSearch === searchQuery) return;
    if (hasOpenDirtyReviewForm()) {
      saveDraftsToSession();
    }
    searchQuery = nextSearch;
    currentPage = 1;
    renderList();
  };
  searchInput.addEventListener('input', () => {
    if (isComposing) return;
    applySearch();
  });
  searchInput.addEventListener('compositionend', () => {
    isComposing = false;
    applySearch();
  });
  searchInput.addEventListener('keydown', (event) => {
    if (event.isComposing || event.keyCode === 229 || isComposing) return;
    if (event.key === 'Escape' && searchInput.value) {
      event.preventDefault();
      searchInput.value = '';
      applySearch();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      applySearch();
    }
  });
  byId('clearSearch').addEventListener('click', () => {
    searchInput.value = '';
    applySearch();
    searchInput.focus();
  });

  byId('sortSelect').addEventListener('change', () => {
    const nextSort = byId('sortSelect').value;
    if (nextSort === sortOrder) return;
    if (hasOpenDirtyReviewForm()) {
      byId('sortSelect').value = sortOrder;
      saveDraftsToSession();
      requestAction(
        'view-change',
        '当前有未保存的复查草稿，切换排序将收起展开的复查表单（草稿已自动暂存到当前会话，重新打开该记录可继续填写）。是否继续？',
        () => {
          sortOrder = nextSort;
          byId('sortSelect').value = sortOrder;
          currentPage = 1;
          renderList();
        },
        '确认切换视图'
      );
      return;
    }
    sortOrder = nextSort;
    currentPage = 1;
    renderList();
  });

  byId('prevPage').addEventListener('click', () => {
    if (currentPage <= 1) return;
    runWithReviewDraftGuard('切换分页', () => {
      currentPage -= 1;
      renderList();
    });
  });
  byId('nextPage').addEventListener('click', () => {
    runWithReviewDraftGuard('切换分页', () => {
      currentPage += 1;
      renderList();
    });
  });

  byId('resetFiltersBtn').addEventListener('click', () => {
    filter = 'all';
    searchQuery = '';
    searchInput.value = '';
    currentPage = 1;
    renderList();
  });

  function requestAction(kind, message, action, confirmText) {
    closePending();
    pending = action;
    byId('pendingMessage').textContent = message;
    byId('confirmAction').textContent = confirmText;
    byId('pendingAction').hidden = false;
    byId('pendingAction').dataset.kind = kind;
    byId('confirmAction').focus();
  }

  function closePending() {
    importRequest += 1;
    pending = null;
    byId('pendingAction').hidden = true;
  }

  byId('confirmAction').addEventListener('click', () => {
    const action = pending;
    closePending();
    if (action) action();
  });
  byId('cancelAction').addEventListener('click', () => {
    closePending();
    byId('loadSample').focus();
  });

  byId('loadSample').addEventListener('click', () => {
    if (isQuarantined()) return;
    closePending();
    const apply = () => {
      const candidate = JSON.parse(JSON.stringify(globalThis.DECISION_REVIEW_SAMPLE));
      const checked = core.validateState(candidate, getToday(), new Date().toISOString(), getActiveTimeZone());
      if (!checked.ok) {
        setStatus(`无法在当前基准日（${getToday()}）载入合成示例：${checked.error}`, true);
        return;
      }
      state = checked.value;
      clearAllDrafts();
      resetForm();
      currentPage = 1;
      persist('已载入合成示例。');
      render();
    };
    if (hasUserData()) {
      requestAction(
        'sample',
        `将替换 ${state.decisions.length} 条决策、${state.legacyNotes.length} 条旧版原文以及当前未保存草稿。`,
        apply,
        '确认载入合成示例'
      );
    } else {
      apply();
    }
  });

  byId('clearAll').addEventListener('click', () => {
    if (isQuarantined()) return;
    closePending();
    if (!hasUserData()) {
      setStatus('当前没有可清空的数据。');
      return;
    }
    requestAction(
      'clear',
      `将清空 ${state.decisions.length} 条决策、${state.legacyNotes.length} 条旧版原文以及当前未保存草稿。`,
      () => {
        state = core.emptyState();
        clearAllDrafts();
        resetForm();
        currentPage = 1;
        persist('已清空本工具的本机数据。');
        render();
      },
      '确认清空全部数据'
    );
  });

  byId('importTrigger').addEventListener('click', () => {
    if (isQuarantined()) return;
    byId('importFile').click();
  });
  byId('importFile').addEventListener('change', async () => {
    const file = byId('importFile').files[0];
    byId('importFile').value = '';
    if (!file || isQuarantined()) return;
    closePending();
    if (file.size > core.MAX_IMPORT_BYTES) {
      setStatus('导入检查失败，现有数据未改变：备份文件超过 10 MB 上限。', true);
      return;
    }
    const request = importRequest;
    const actionPanel = byId('actionPanel');
    actionPanel.setAttribute('aria-busy', 'true');
    setStatus('正在加载并校验 JSON 备份…');
    try {
      const content = await file.text();
      if (request !== importRequest) return;
      const parsed = core.parseBackup(content, getToday(), new Date().toISOString(), getActiveTimeZone());
      if (!parsed.ok) {
        setStatus(`导入检查失败，现有数据未改变：${parsed.error}`, true);
        return;
      }
      setStatus('备份校验通过，等待确认导入。');
      requestAction(
        'import',
        `校验通过：${parsed.value.decisions.length} 条决策、${parsed.value.legacyNotes.length} 条旧版原文。确认后才替换当前 ${state.decisions.length} 条决策及未保存草稿。`,
        () => {
          state = parsed.value;
          clearAllDrafts();
          resetForm();
          currentPage = 1;
          persist('JSON 备份已导入。');
          render();
        },
        '确认导入并替换'
      );
    } catch (_) {
      if (request === importRequest) {
        setStatus('导入读取失败，现有数据未改变。请重新选择可读取的 JSON 文件。', true);
      }
    } finally {
      actionPanel.setAttribute('aria-busy', 'false');
    }
  });

  function download(filename, type, content) {
    const link = document.createElement('a');
    const url = URL.createObjectURL(new Blob([content], { type }));
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  byId('exportJson').addEventListener('click', () => {
    if (isQuarantined() || isDraftDirty()) return;
    download(`decision-review-${getToday()}.json`, 'application/json', JSON.stringify(state, null, 2));
  });
  byId('exportMarkdown').addEventListener('click', () => {
    if (isQuarantined() || isDraftDirty()) return;
    download(`decision-review-${getToday()}.md`, 'text/markdown', core.exportMarkdown(state));
  });

  // Quarantine Recovery Controls
  byId('quarantineExportJson').addEventListener('click', () => {
    if (!isQuarantined()) return;
    download(`decision-review-quarantine-raw-${getToday()}.json`, 'application/json', quarantinedRaw);
    setStatus('已导出原始未解析备份 (.json)。');
  });
  byId('quarantineExportTxt').addEventListener('click', () => {
    if (!isQuarantined()) return;
    download(`decision-review-quarantine-raw-${getToday()}.txt`, 'text/plain;charset=utf-8', quarantinedRaw);
    setStatus('已导出原始文本备份 (.txt)。');
  });
  byId('quarantineRemoveToday').addEventListener('click', () => {
    const nextUrl = new URL(location.href);
    nextUrl.searchParams.delete('today');
    location.assign(nextUrl.toString());
  });
  byId('quarantineRetry').addEventListener('click', () => load());
  byId('quarantineResetTrigger').addEventListener('click', () => {
    byId('quarantineResetBox').hidden = false;
    byId('quarantineResetConfirm').focus();
  });
  byId('quarantineResetCancel').addEventListener('click', () => {
    byId('quarantineResetBox').hidden = true;
    byId('quarantineResetTrigger').focus();
  });
  byId('quarantineResetConfirm').addEventListener('click', () => {
    if (!isQuarantined()) return;
    exitQuarantine();
    state = core.emptyState();
    clearAllDrafts();
    resetForm();
    if (isSimulationMode) {
      safeStorageSet(sessionStorage, core.SIM_STORAGE_KEY, JSON.stringify(state));
      setStatus('已在模拟日期沙盒中从空白开始；真实浏览器 localStorage 未受影响。');
    } else {
      safeStorageRemove(localStorage, core.STORAGE_KEY);
      persist('已清除损坏存储并从空白账本重新开始。');
    }
    render();
  });

  byId('migrateLegacy').addEventListener('click', () => {
    if (isQuarantined()) return;
    const note = JSON.parse(byId('legacyPanel').dataset.note);
    if (state.legacyNotes.some((item) => item.before === note.before && item.after === note.after)) {
      setStatus('同一份旧版原文已经导入。');
      return;
    }
    state.legacyNotes.push(note);
    state.isSample = state.decisions.some((item) => item.origin === 'synthetic');
    persist('旧版原文已导入；未生成概率或实际结果。');
    byId('legacyPanel').hidden = true;
    render();
  });
  byId('dismissLegacy').addEventListener('click', () => {
    byId('legacyPanel').hidden = true;
  });

  document.addEventListener('compositionstart', () => { isComposing = true; });
  document.addEventListener('compositionend', () => { isComposing = false; });
  document.addEventListener('keydown', (event) => {
    if (event.isComposing || event.keyCode === 229 || isComposing) return;
    if (event.key === 'Escape' && !byId('pendingAction').hidden) {
      event.preventDefault();
      closePending();
    }
  });

  window.addEventListener('beforeunload', (event) => {
    if (isDraftDirty()) {
      event.preventDefault();
      event.returnValue = '';
    }
  });

  window.addEventListener('online', updateOfflineBadge);
  window.addEventListener('offline', updateOfflineBadge);

  initThemeControls();
  initTimeZoneControl();
  updateOfflineBadge();
  load();
})();
