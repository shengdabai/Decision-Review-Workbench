# Decision Review Workbench · 决策复查工作台

> **Zero-telemetry, offline-first decision journal & Brier score calibration workbench.**  
> Log falsifiable pre-decision forecasts before knowing the outcome, keep immutable prediction version history, resolve binary outcomes on due dates, and calibrate your judgment against the `0.250` random baseline — with zero backend, zero login, zero tracking, and zero runtime dependencies.

[English Overview](#english-overview) · [快速开始](#快速开始) · [对比同类工具](#对比同类工具) · [校准仪表盘与评分](#校准仪表盘与评分) · [数据安全与恢复](#数据安全与恢复) · [开发与验证](#开发与验证) · [Pro & Commercial](#pro--commercial) · [许可](#许可)

---

## English Overview

**Decision Review Workbench** is a single-page, zero-dependency, MIT-licensed calibration workbench designed for founders, engineers, researchers, and independent decision makers who want verifiable judgment records that stay 100% on their own machine.

- **Zero-Install Launch**: Open directly on [GitHub Pages](https://shengdabai.github.io/Decision-Review-Workbench/), or download a single self-contained offline file (`standalone.html` or `单文件入口.html`) and double-click it in any modern browser — no Node.js, no server, and no network access required.
- **Immutable Pre-Decision Versions**: Revising an open prediction appends a new timestamped version (`v1 → v2 → ...`) with probability deltas instead of overwriting prior reasoning. Resolved decisions are permanently locked against retroactive forecast edits.
- **Calibration Dashboard (`origin=user` only)**: Computes Brier Score, Brier Skill Score (BSS vs the `0.250` coin-flip baseline), average forecast probability vs actual outcome rate, 5-bucket calibration table + inline SVG calibration plot, and top bias categories — strictly excluding synthetic samples.
- **Data-Loss Protection**: Corrupted or incompatible `localStorage` payloads trigger **Read-Only Quarantine Recovery Mode** (raw unparsed export, retry, or double-confirmed reset) instead of silently overwriting user data. Date simulation (`?today=YYYY-MM-DD`) runs in an isolated `sessionStorage` sandbox and never touches the real `localStorage` ledger.
- **Built for Daily Craft**: Zero-FOUC Light/Dark/System themes (WCAG AA contrast), dynamic browser IANA timezone with manual selector, CJK IME composition guards, `sessionStorage` draft auto-save with `beforeunload` warning, full keyword search/sort, and 25-item pagination scaling smoothly to thousands of records.

---

## 快速开始

在知道结果之前写下预测和理由，到期再记录实际结果。无需安装、登录或联网。

### 方式 1：零安装浏览器直接使用（GitHub Pages）

直接打开在线静态页（全部计算与数据仍仅保存在你的本地浏览器，零网络上报）：  
`https://shengdabai.github.io/Decision-Review-Workbench/`

### 方式 2：离线单文件本地使用

1. 下载仓库中的 `standalone.html`（或中文文件名 `单文件入口.html`），双击即可在浏览器离线打开。
2. 首次体验可点击 **载入合成示例** 查看版本历史与复查流程；再记录你自己的真实判断（如：“周五下班前是否会收到书面反馈？”）。
3. 换浏览器、换目录或在 `index.html` 与单文件入口之间切换前，先从旧入口点击 **导出全部数据 JSON**，再在新入口导入（导入为整份校验替换，确认前不改写原账本）。

默认自动读取浏览器的 IANA 本地时区（无法识别时回退 `UTC`），也可在页面右上角手动切换标准时区（如 `UTC`、`Etc/GMT-8`、`America/New_York`、`Europe/London`、`Asia/Tokyo`）。

---

## 对比同类工具

| 维度 | Decision Review Workbench | Fatebook | Metaculus | Notion 决策模板 |
| --- | --- | --- | --- | --- |
| **100% 离线运行 / 零遥测** | 支持（单文件 `file://` 可用） | 否（云端账号） | 否（公开社区平台） | 否（云端依赖） |
| **零账号锁定与纯文本便携** | JSON + Markdown 完整导出 | 需账号导出 | 公开/账号绑定 | 导出格式重度耦合 |
| **不可覆盖的预测版本历史** | 原生保留全部历史版本与概率差值 | 基础更新记录 | 社区时间线 | 依赖手工维护 |
| **Brier 分数与 0.250 基线校准** | 原生 Brier / BSS / 分桶图 / 偏差分布 | 支持基础校准 | 支持完整社区评分 | 需手工建公式 |
| **合成示例与真实校准隔离** | 逐条 `origin` 强隔离 | 不适用 | 不适用 | 易混入模板数据 |
| **损坏数据只读隔离恢复** | 原生只读隔离 + 原始备份导出 | 云端托管 | 云端托管 | 云端托管 |

---

## 校准仪表盘与评分

- **Brier 分数**：预测概率与二元实际结果（`1` 发生 / `0` 未发生）差值平方的平均值，范围 `0–1`，越低表示概率误差越小。
- **Brier Skill Score（BSS）**：`1 - Brier / 0.250`，用于对照 50% 盲猜随机基线（`0.250`）；正值代表优于随机基线。
- **统计边界**：仅统计 `origin=user` 且已完成二元复查的记录；合成示例（`origin=synthetic`）、未复查与结果未知记录全部排除。单条决策使用最后一个事前预测版本计分，同时完整保留历史版本用于回看思维演化。
- **小样本提示**：少于 10 条已复查记录时，分数波动较大，工具会明确提示勿过度解读。

---

## 数据安全与恢复

- **专属存储键（不破坏同域应用）**：仅读写本应用专属键（`decisionReviewWorkbench.v2`、`decisionReviewWorkbench.theme`、`decisionReviewWorkbench.timeZone` 与会话级 `sessionStorage` 草稿/模拟键），**绝不调用 `localStorage.clear()`**。
- **只读隔离恢复模式**：启动加载时，若 `localStorage` 中已有数据无法通过校验（例如 JSON 损坏或与模拟日期冲突），页面自动进入只读隔离模式，**绝不静默覆盖原数据**；提供导出原始未解析备份（`.json`/`.txt`）、移除 `?today=` 重试以及显式二次确认重置。
- **模拟日期沙盒隔离**：地址栏携带 `?today=YYYY-MM-DD` 进行日期测试时，所有写入均隔离在 `sessionStorage`，不会污染真实 `localStorage` 账本。
- **草稿自动暂存与防丢保护**：事前预测表单与卡片内复查表单的未保存内容均自动暂存至 `sessionStorage`；存在未保存草稿时自动禁用导出并给出原因提示、切换筛选前触发确认，并在关闭/刷新标签页时触发 `beforeunload` 提醒。
- **导入原子校验**：单次 JSON 导入上限 `10 MB`，须依次通过格式、版本、时间顺序与字段校验，预览条数并经页内确认后才整份替换。
- **v1 兼容只读迁移**：若同源浏览器存在旧版自由文本键 `decision-lab-20261026-v1`，支持显式导入为只读原文存档，不伪造概率或结果，也不进入校准统计。

---

## 已知限制

- 仅支持二元结果（发生 / 未发生）；连续值、多分类与未决结果不参与 Brier 计算。
- 工具不验证用户输入证据、身份或自报复查日期的现实真实性；本机时间戳仅用于本地审计顺序校验。
- 浏览器清理站点数据会删除 `localStorage` 中的本地记录，重要账本请定期导出 JSON 备份。
- 无云同步、多人协作或推送提醒。

---

## 目录结构

| 路径 | 用途 |
| --- | --- |
| [`index.html`](index.html) | 多文件版浏览器入口（含 SEO/OpenGraph/JSON-LD 元数据） |
| [`standalone.html`](standalone.html) / [`单文件入口.html`](单文件入口.html) | 零外部依赖的可复现单文件离线包（由构建脚本生成） |
| [`theme-init.js`](theme-init.js) | 首屏阻塞式主题初始化脚本（深色模式零 FOUC） |
| [`core.js`](core.js) | 领域模型、动态 IANA 时区校验、校准统计、检索排序与导出逻辑 |
| [`app.js`](app.js) | 状态管理、隔离恢复、草稿暂存、校准仪表盘与无障碍交互 |
| [`sample-data.js`](sample-data.js) | 合成示例数据（与真实记录严格隔离） |
| [`styles.css`](styles.css) | 浅色/深色双主题语义设计 token 与 1440/768/390/320 响应式样式 |
| [`scripts/build-standalone.mjs`](scripts/build-standalone.mjs) | 零依赖单文件构建与 `--check` 一致性校验脚本 |
| [`tests/core.test.cjs`](tests/core.test.cjs)、[`tests/bundle.test.cjs`](tests/bundle.test.cjs) | 核心逻辑与单文件一致性自动化测试套件 |
| [`shots.cjs`](shots.cjs) | 可移植 Playwright 端到端验收与截图脚本 |
| [`manifest.webmanifest`](manifest.webmanifest)、[`icon.svg`](icon.svg)、[`llms.txt`](llms.txt) | 离线 PWA 清单、矢量图标与 GEO/AI 可读说明 |
| [`SPEC.md`](SPEC.md)、[`CHANGELOG.md`](CHANGELOG.md) | 产品规格与公开变更日志 |

---

## 开发与验证

核心运行与测试零外部依赖，仅需 Node.js 20+（推荐 Node.js 22，见 `.nvmrc`）：

```bash
git clone https://github.com/shengdabai/Decision-Review-Workbench.git
cd Decision-Review-Workbench

# 本地静态预览（或直接用浏览器打开 index.html / standalone.html）
python3 -m http.server 8000

# 语法检查、单文件一致性校验与全部单元测试
npm run verify

# 修改源码后重新生成 standalone.html 与 单文件入口.html
npm run build

# 可选：运行 Playwright 无头浏览器端到端验证与截图（需本机安装 playwright）
PLAYWRIGHT_MODULE=playwright node shots.cjs index.html
```

---

## Pro & Commercial

The MIT-licensed offline workbench is free and open-source forever with zero telemetry or paywalled core features.

If your team or organization needs custom calibration workflows, private self-hosted deployment, team review schemas, or decision-process consulting, reach out directly:

- Website: [https://zturnsgo.com](https://zturnsgo.com)
- Contact: `tony@zturnsgo.com`

---

## 许可

本项目采用 [MIT License](LICENSE) 开源许可。
