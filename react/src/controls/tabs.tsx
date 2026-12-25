// Copyright (c) 2026 Philipp Orlov

import { KeyboardEvent, useRef } from 'react';

import { Icon } from './basics';

export interface TabItem<T extends string> {
  value: T;
  label: string;
  icon?: string;
}

export interface TabsProps<T extends string> {
  label: string;
  value: T;
  tabs: readonly TabItem<T>[];
  onChange: (value: T) => void;
}

/** A row of tabs; the page shows the panel of `value` itself. The arrow keys move between tabs. */
export function Tabs<T extends string>({ label, value, tabs, onChange }: TabsProps<T>) {
  const row = useRef<HTMLDivElement>(null);
  const key = (event: KeyboardEvent): void => {
    const at = tabs.findIndex(t => t.value === value);
    const to =
      event.key === 'ArrowRight' ? (at + 1) % tabs.length : event.key === 'ArrowLeft' ? (at + tabs.length - 1) % tabs.length : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : -1;
    if (to < 0) return;
    event.preventDefault();
    onChange(tabs[to].value);
    (row.current?.children[to] as HTMLElement | undefined)?.focus();
  };
  return (
    <div className="wk-tabs" role="tablist" aria-label={label} ref={row} onKeyDown={key}>
      {tabs.map(t => (
        <button key={t.value} type="button" role="tab" aria-selected={t.value === value} tabIndex={t.value === value ? 0 : -1} onClick={() => onChange(t.value)}>
          {t.icon && <Icon name={t.icon} />}
          <span>{t.label}</span>
        </button>
      ))}
    </div>
  );
}
