# Changelog

All notable changes to Decision Review Workbench are documented in this file.

## [2.1.0] - 2026-12-29

### Security & Data Integrity
- Added **Read-Only Quarantine Recovery Mode** when stored `localStorage` data fails validation: preserves raw data untouched without overwriting, supports raw `.json`/`.txt` export, `?today=` removal retry, and double-confirmed reset.
- Isolated `?today=YYYY-MM-DD` date simulations to `sessionStorage` so simulated dates never modify or corrupt the real `localStorage` ledger.
- Fixed edit-vs-resolve state conflict: resolving a decision currently open in revision mode immediately resets the revision form; guarded submit paths with dedicated form-level `role="alert"` messaging.
- Tightened numeric input validation to strict decimal digits (`/^\d+$/`), rejecting hex (`0x10`) and scientific notation (`1e2`).
- Hardened Markdown export against newline/heading/code-fence injection and included full v1 `legacyNotes` `before`/`after` verbatim blocks.
- Added 10 MB file size cap on JSON backup imports and distinguished browser storage permission (`SecurityError`) vs quota errors.

### Features & Craft
- Replaced hardcoded regional timezone with dynamic browser IANA timezone detection (`Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'`) plus user-selectable standard IANA presets.
- Added zero-FOUC Light/Dark/System themes (`theme-init.js` + full WCAG AA dark semantic tokens) and explicit theme toggle.
- Added pure HTML/SVG **Calibration Dashboard** (`origin=user` only): Brier vs `0.250` random baseline (BSS), average forecast probability vs actual outcome rate, 5-bucket calibration table + inline SVG scatter plot, and top bias categories.
- Added collapsible `<details>` prediction version history with probability deltas on every decision card.
- Added IME-safe live keyword search, 4 sort modes, filter counts, 25-items-per-page pagination (scaling smoothly to 2,000+ records with `< 3,000` DOM nodes), and 1-click filter reset empty state.
- Added `sessionStorage` auto-save for both main form and inline review drafts, filter-switch confirmation, and `beforeunload` warning.
- Completed accessibility bindings (`for`/`id` on dynamically generated review forms, exact invalid field focus, `aria-describedby`, `role="alert"`, `prefers-reduced-motion: reduce`, CJK IME guards, `Cmd/Ctrl+Enter` and `Escape` shortcuts).
- Added zero-dependency `scripts/build-standalone.mjs` (`--check` parity mode) building both `standalone.html` and `单文件入口.html`, GitHub Actions CI, `package.json` + `package-lock.json`, `.nvmrc`, `manifest.webmanifest`, `icon.svg`, and `llms.txt`.

## [2.0.0] - 2026-10-29

- Initial open-source offline-first release with multi-version pre-decision forecasts, binary outcome review, Brier scoring, synthetic/user source isolation, v1 legacy plain-text migration, and JSON/Markdown export.
