# @web-ui-kit/react

React 19 components over [@web-ui-kit/core](../core). They hold only what is React's; the logic is in core. They need no
Material package: `styles.css` has the Material 3 colors as `--mat-sys-*` variables, light and dark, and the classes
`wk-*` of the components.

| Entry point | Contents | Core it calls |
| --- | --- | --- |
| `@web-ui-kit/react/charts` | `LineChart` (crosshair, zoom by dragging, smoothing, log scale, table), `TrendLine`, `MatrixChart`, `RidgeChart`, `BarList`, `ColumnChart`, `PartsBar`, `ChartTooltip`; the hooks `useSize`, `useCanvas` | `plot` |
| `@web-ui-kit/react/controls` | `Button`, `IconButton`, `Icon`, `Card`, `Chip`, `ProgressBar`, `EmptyState`, `Select`, `TextField`, `Switch`, `Slider`, `Segmented`, `Tabs`, `Dialog` | |
| `@web-ui-kit/react/data-grid` | `DataGrid`: sorting, a filter, only the rows in view | `grid` |
| `@web-ui-kit/react/graph` | `GraphView`: a directed graph with nodes that open into the graph inside them; move, zoom, selection, arrow keys | `graph`, `plot` |
| `@web-ui-kit/react/split` | `Split`: two panes with a sash for mouse, touch and keyboard | `split` |
| `@web-ui-kit/react/theme` | `useTheme`, `useDark`, `usePlotColors`, `ThemeToggle` | `theme`, `plot` |
| `@web-ui-kit/react/styles.css` | the colors and the classes; import it once | |

```tsx
import '@web-ui-kit/react/styles.css';
import { LineChart } from '@web-ui-kit/react/charts';

<LineChart label="Loss" xLabel="epoch" series={[{ key: 'loss', label: 'training', color: '#2a78d6', x: [1, 2, 3], y: [2.1, 1.4, 1.1] }]} />;
```

The icons are ligatures of the Material Icons font: the app brings it (npm package `material-icons`).

## Not written yet

These Angular components have no React sibling: grouping, paging and column drag of `ui-data-grid`, `ui-sparkline-chart`,
`ui-hex-dump`, `ui-dewarp-viewer`, `ui-upload`, `ui-text-editor`, `ui-spreadsheet`, `ui-presentation`, `ui-date`,
`ui-json-editor`. Before you write one, move the logic that is still in the Angular component into core.

## Build and test

```sh
cd ../core && npm install && npm run build
cd ../react && npm install && npm test && npm run build
```
