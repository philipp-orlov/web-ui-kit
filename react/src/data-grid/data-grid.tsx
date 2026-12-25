// Copyright (c) 2026 Philipp Orlov

import { ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { columnText, columnTitle, columnValue, filterItems, GridColumn, SortDescriptor, sortItems } from '@web-ui-kit/core/grid';

import { Icon } from '../controls/basics';

export interface DataGridColumn<T> extends GridColumn<T> {
  /** What a cell shows; the text of the value when not given. */
  render?: (row: T) => ReactNode;
  align?: 'left' | 'right';
}

export interface DataGridProps<T> {
  rows: readonly T[];
  columns: readonly DataGridColumn<T>[];
  /** Identifies a row. */
  rowKey: (row: T, index: number) => string | number;
  sort?: SortDescriptor;
  filter?: Record<string, string>;
  onRowClick?: (row: T, index: number) => void;
  selected?: string | number | null;
  /** The name of the table for screen readers. */
  label: string;
}

const ROW = 30; // the height of a row in styles/components.css
const SPARE = 8;

/** A table that sorts by a click on a header and draws only the rows in view. */
export function DataGrid<T>({ rows, columns, rowKey, sort: initial, filter, onRowClick, selected, label }: DataGridProps<T>) {
  const [sort, setSort] = useState<SortDescriptor | null>(initial ?? null);
  const [view, setView] = useState({ top: 0, height: 600 });
  const box = useRef<HTMLDivElement>(null);
  const shown = columns.filter(c => !c.hidden);
  const items = useMemo(() => {
    const all = rows.map((row, index) => ({ row, index }));
    return sortItems(filterItems(all, columns, filter ?? {}), columns, sort ? [sort] : []);
  }, [rows, columns, filter, sort]);

  useEffect(() => {
    const element = box.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => setView(v => ({ ...v, height: element.clientHeight })));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const first = Math.max(0, Math.min(Math.floor(view.top / ROW) - SPARE, items.length - 1));
  const last = Math.min(items.length, Math.ceil((view.top + view.height) / ROW) + SPARE);
  const clickHeader = (column: DataGridColumn<T>): void => {
    // numbers from the largest first, then the other way, then the original order
    const start = column.align === 'right' ? 'desc' : 'asc';
    setSort(s => (s?.field !== column.field ? { field: column.field, dir: start } : s.dir === start ? { field: column.field, dir: start === 'asc' ? 'desc' : 'asc' } : null));
  };
  return (
    <div className="wk-grid" ref={box} onScroll={e => setView({ top: e.currentTarget.scrollTop, height: e.currentTarget.clientHeight })}>
      <table aria-label={label} aria-rowcount={items.length + 1}>
        <thead>
          <tr>
            {shown.map(c => {
              const dir = sort?.field === c.field ? sort.dir : null;
              return (
                <th key={c.field} className={c.align} style={{ width: c.width }} aria-sort={dir === 'asc' ? 'ascending' : dir === 'desc' ? 'descending' : undefined}>
                  {c.sortable === false ? (
                    columnTitle(c as GridColumn<never>)
                  ) : (
                    <button type="button" onClick={() => clickHeader(c)}>
                      {columnTitle(c as GridColumn<never>)}
                      {dir && <Icon name={dir === 'asc' ? 'arrow_upward' : 'arrow_downward'} />}
                    </button>
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {first > 0 && <tr aria-hidden="true" style={{ height: first * ROW }} />}
          {items.slice(first, last).map(({ row, index }) => {
            const key = rowKey(row, index);
            return (
              <tr
                key={key}
                className={[selected === key && 'selected', onRowClick && 'clickable'].filter(Boolean).join(' ') || undefined}
                tabIndex={onRowClick ? 0 : undefined}
                onClick={() => onRowClick?.(row, index)}
                onKeyDown={e => e.key === 'Enter' && onRowClick?.(row, index)}
              >
                {shown.map(c => (
                  <td key={c.field} className={c.align}>
                    {c.render ? c.render(row) : columnText(c as GridColumn<never>, columnValue(c, row))}
                  </td>
                ))}
              </tr>
            );
          })}
          {last < items.length && <tr aria-hidden="true" style={{ height: (items.length - last) * ROW }} />}
        </tbody>
      </table>
    </div>
  );
}
