// Copyright (c) 2026 Philipp Orlov

// The look of the grid. The cells are paper in a dark theme too, for a file has its own colors; the headers follow the theme.

export const GRID_CSS = `
.ui-sheet-frame { position: relative; width: 100%; height: 100%; overflow: hidden; --ui-sheet-accent: #1a73e8; }
.ui-sheet-scroll { position: absolute; inset: 0; overflow: auto; overscroll-behavior: contain; background: var(--mat-sys-surface-container-highest, #e4e4e4); }
.ui-sheet-space { position: relative; }
.ui-sheet-view { position: sticky; top: 0; left: 0; overflow: hidden; user-select: none; -webkit-user-select: none; cursor: cell; }
.ui-sheet-pane { position: absolute; overflow: hidden; background: #fff; color: #000; }
.ui-sheet-pane.frozen-rows { border-bottom: 1px solid #8a8a8a; }
.ui-sheet-pane.frozen-columns { border-right: 1px solid #8a8a8a; }
.ui-sheet-layer { position: absolute; inset: 0; }
.ui-sheet-pane i { position: absolute; background: #dadce0; }
.ui-sheet-fill { position: absolute; }
.ui-sheet-cell { position: absolute; box-sizing: border-box; display: flex; overflow: hidden; border: 0 solid transparent; line-height: 1.22; }
.ui-sheet-cell > span { min-width: 0; white-space: pre; }
.ui-sheet-cell.wrap > span { white-space: pre-wrap; overflow-wrap: break-word; }
.ui-sheet-cell mark { background: #ffe08a; color: inherit; }
.ui-sheet-filter { position: absolute; box-sizing: border-box; display: grid; place-items: center; padding: 0; border: 1px solid #b0b0b0; border-radius: 3px; background: #f5f5f5; color: #444; cursor: pointer; }
.ui-sheet-filter.on { background: var(--ui-sheet-accent); border-color: var(--ui-sheet-accent); color: #fff; }
.ui-sheet-filter::before { content: ""; border: 3.5px solid transparent; border-top-color: currentColor; border-bottom: 0; }
.ui-sheet-head { position: absolute; overflow: hidden; background: var(--mat-sys-surface-container, #f3f3f3); color: var(--mat-sys-on-surface-variant, #555); font-family: system-ui, sans-serif; }
.ui-sheet-head.columns { cursor: s-resize; }
.ui-sheet-head.rows { cursor: e-resize; }
.ui-sheet-head div { position: absolute; box-sizing: border-box; display: grid; place-items: center; overflow: hidden; border: 0 solid var(--mat-sys-outline-variant, #cfcfcf); }
.ui-sheet-head.columns div { border-width: 0 1px 1px 0; }
.ui-sheet-head.rows div { border-width: 0 1px 1px 0; }
.ui-sheet-head div.part { background: var(--mat-sys-surface-container-highest, #dcdcdc); color: var(--mat-sys-on-surface, #222); }
.ui-sheet-head div.whole { background: var(--mat-sys-primary, #1a73e8); color: var(--mat-sys-on-primary, #fff); }
.ui-sheet-head div.gap { box-shadow: inset 3px 0 0 -1px var(--mat-sys-outline, #888); }
.ui-sheet-head.rows div.gap { box-shadow: inset 0 3px 0 -1px var(--mat-sys-outline, #888); }
.ui-sheet-resize { cursor: col-resize !important; }
.ui-sheet-resize.rows, .ui-sheet-resize.rows * { cursor: row-resize !important; }
.ui-sheet-corner { position: absolute; top: 0; left: 0; box-sizing: border-box; border: 0 solid var(--mat-sys-outline-variant, #cfcfcf); border-width: 0 1px 1px 0; background: var(--mat-sys-surface-container, #f3f3f3); cursor: pointer; }
.ui-sheet-tint { position: absolute; background: color-mix(in srgb, var(--ui-sheet-accent) 12%, transparent); pointer-events: none; }
.ui-sheet-range { position: absolute; box-sizing: border-box; border: 2px solid var(--ui-sheet-accent); pointer-events: none; }
.ui-sheet-range.active { border-width: 1px; }
.ui-sheet-range.copied { border-style: dashed; }
.ui-sheet-range.target { border-style: dashed; border-color: #5f6368; }
.ui-sheet-range.ref { border-color: var(--ref); background: color-mix(in srgb, var(--ref) 14%, transparent); }
.ui-sheet-edge { position: absolute; cursor: move; }
.ui-sheet-handle { position: absolute; box-sizing: border-box; width: 9px; height: 9px; border: 1px solid #fff; background: var(--ui-sheet-accent); cursor: crosshair; }
.ui-sheet-chart { position: absolute; cursor: default; box-shadow: 0 0 0 1px #d0d0d0; background: #fff; }
.ui-sheet-chart svg { display: block; width: 100%; height: 100%; pointer-events: none; }
.ui-sheet-chart.on { box-shadow: 0 0 0 2px var(--ui-sheet-accent); }
.ui-sheet-chart b { position: absolute; width: 10px; height: 10px; border: 1px solid #fff; border-radius: 50%; background: var(--ui-sheet-accent); }
.ui-sheet-input { position: absolute; z-index: 2; box-sizing: border-box; margin: 0; padding: 0 3px; border: 2px solid var(--ui-sheet-accent); outline: 0; border-radius: 0; background: #fff; color: #000; resize: none; overflow: hidden; line-height: 1.22; white-space: pre-wrap; box-shadow: 0 2px 6px rgb(0 0 0 / 25%); }
.ui-sheet-input.idle { opacity: 0; pointer-events: none; }
.ui-sheet-help { position: absolute; z-index: 3; min-width: 220px; max-width: 420px; max-height: 240px; overflow: auto; border: 1px solid var(--mat-sys-outline-variant, #ccc); border-radius: 6px; background: var(--mat-sys-surface-container, #fff); color: var(--mat-sys-on-surface, #222); box-shadow: 0 4px 12px rgb(0 0 0 / 25%); font: 12px/1.4 system-ui, sans-serif; cursor: default; }
.ui-sheet-help div { padding: 4px 10px; }
.ui-sheet-help .item { cursor: pointer; }
.ui-sheet-help .item.on { background: var(--mat-sys-secondary-container, #d3e3fd); color: var(--mat-sys-on-secondary-container, #041e49); }
.ui-sheet-help small { display: block; color: var(--mat-sys-on-surface-variant, #555); }
`;
