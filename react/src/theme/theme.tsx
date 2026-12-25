// Copyright (c) 2026 Philipp Orlov

// The color scheme as React state, over @web-ui-kit/core/theme.

import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { DARK_PLOT, LIGHT_PLOT, PlotColors } from '@web-ui-kit/core/plot';
import { applyTheme, DEFAULT_THEME_STORAGE_KEY, saveTheme, storedTheme, THEME_OPTIONS, ThemeChoice } from '@web-ui-kit/core/theme';

import { Icon } from '../controls/basics';

/** The user's choice (light, dark or the system's setting), remembered in the browser. */
export function useTheme(key = DEFAULT_THEME_STORAGE_KEY): [ThemeChoice, (choice: ThemeChoice) => void] {
  const [choice, setChoice] = useState<ThemeChoice>(() => storedTheme(key));
  useEffect(() => applyTheme(choice), [choice]);
  const choose = useCallback(
    (next: ThemeChoice) => {
      saveTheme(next, key);
      setChoice(next);
    },
    [key],
  );
  return [choice, choose];
}

const darkQuery = (): MediaQueryList | null => (typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null);

function watchDark(changed: () => void): () => void {
  const observer = new MutationObserver(changed);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  const query = darkQuery();
  query?.addEventListener('change', changed);
  return () => {
    observer.disconnect();
    query?.removeEventListener('change', changed);
  };
}

/** Whether the page is dark now, whoever decided it. */
export function useDark(): boolean {
  return useSyncExternalStore(watchDark, () => {
    const set = document.documentElement.getAttribute('data-theme');
    return set ? set === 'dark' : (darkQuery()?.matches ?? false);
  });
}

/** The plot colors for the page's color scheme. */
export function usePlotColors(): PlotColors {
  return useDark() ? DARK_PLOT : LIGHT_PLOT;
}

/** A button that goes from the system's setting to light to dark. */
export function ThemeToggle({ storageKey }: { storageKey?: string }) {
  const [choice, choose] = useTheme(storageKey);
  const at = THEME_OPTIONS.findIndex(o => o.value === choice);
  const next = THEME_OPTIONS[(at + 1) % THEME_OPTIONS.length];
  const text = `Theme: ${THEME_OPTIONS[at].label}. Change to ${next.label}`;
  return (
    <button type="button" className="wk-icon-button" title={text} aria-label={text} onClick={() => choose(next.value)}>
      <Icon name={THEME_OPTIONS[at].icon} />
    </button>
  );
}
