// Copyright (c) 2026 Philipp Orlov

import { ButtonHTMLAttributes, ReactNode } from 'react';

const join = (...names: (string | false | undefined)[]): string => names.filter(Boolean).join(' ');

/** A Material icon by its name; the page supplies the "Material Icons" font. */
export function Icon({ name, className }: { name: string; className?: string }) {
  return (
    <span className={join('wk-icon', className)} aria-hidden="true">
      {name}
    </span>
  );
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  kind?: 'filled' | 'tonal' | 'outlined' | 'text';
  icon?: string;
}

export function Button({ kind = 'tonal', icon, className, children, ...rest }: ButtonProps) {
  return (
    <button type="button" className={join('wk-button', kind, className)} {...rest}>
      {icon && <Icon name={icon} />}
      {children}
    </button>
  );
}

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon: string;
  /** The accessible name and the tooltip. */
  label: string;
  pressed?: boolean;
}

export function IconButton({ icon, label, pressed, className, ...rest }: IconButtonProps) {
  return (
    <button type="button" className={join('wk-icon-button', pressed && 'pressed', className)} aria-label={label} title={label} aria-pressed={pressed} {...rest}>
      <Icon name={icon} />
    </button>
  );
}

export interface CardProps {
  title?: ReactNode;
  subtitle?: ReactNode;
  /** Buttons at the right of the title. */
  actions?: ReactNode;
  className?: string;
  children?: ReactNode;
}

export function Card({ title, subtitle, actions, className, children }: CardProps) {
  return (
    <section className={join('wk-card', className)}>
      {(title || actions) && (
        <header>
          <div className="titles">
            <h3>{title}</h3>
            {subtitle && <p>{subtitle}</p>}
          </div>
          {actions && <div className="actions">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

export function Chip({ icon, tone, title, children }: { icon?: string; tone?: 'good' | 'warning' | 'critical' | 'active'; title?: string; children: ReactNode }) {
  return (
    <span className={join('wk-chip', tone)} title={title}>
      {icon && <Icon name={icon} />}
      {children}
    </span>
  );
}

/** `value` from 0 to 1; without it the bar says that something is running. */
export function ProgressBar({ value, label }: { value?: number; label: string }) {
  const share = value === undefined ? undefined : Math.min(Math.max(value, 0), 1);
  return (
    <div
      className={join('wk-progress', share === undefined && 'running')}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={share === undefined ? undefined : Math.round(share * 100)}
    >
      <div style={share === undefined ? undefined : { width: `${share * 100}%` }} />
    </div>
  );
}

/** What a view shows when it has nothing to show, and why. */
export function EmptyState({ icon, title, children }: { icon: string; title: string; children?: ReactNode }) {
  return (
    <div className="wk-empty">
      <Icon name={icon} />
      <h3>{title}</h3>
      {children && <p>{children}</p>}
    </div>
  );
}
