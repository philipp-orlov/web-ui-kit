// Copyright (c) 2026 Philipp Orlov

import { ReactNode, useId } from 'react';

import { Icon } from './basics';

export interface Option<T extends string> {
  value: T;
  label: string;
}

export interface SelectProps<T extends string> {
  label: string;
  value: T;
  options: readonly Option<T>[];
  onChange: (value: T) => void;
}

export function Select<T extends string>({ label, value, options, onChange }: SelectProps<T>) {
  return (
    <label className="wk-field">
      <span>{label}</span>
      <select value={value} onChange={e => onChange(e.target.value as T)}>
        {options.map(o => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export interface TextFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** What the browser takes it for: a password is not shown, a number has its keyboard. 'text' when not given. */
  type?: 'text' | 'password' | 'number' | 'email' | 'url' | 'search' | 'tel';
  placeholder?: string;
  icon?: string;
  /** Why the text is not accepted. */
  error?: string;
}

export function TextField({ label, value, onChange, type = 'text', placeholder, icon, error }: TextFieldProps) {
  return (
    <label className={error ? 'wk-field error' : 'wk-field'} title={error}>
      <span>{label}</span>
      <span className="input">
        {icon && <Icon name={icon} />}
        <input type={type} value={value} placeholder={placeholder} spellCheck={false} aria-invalid={!!error} onChange={e => onChange(e.target.value)} />
        {value && (
          <button type="button" aria-label={`Clear ${label}`} onClick={() => onChange('')}>
            <Icon name="close" />
          </button>
        )}
      </span>
    </label>
  );
}

export function Switch({ label, checked, onChange }: { label: ReactNode; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="wk-switch">
      <input type="checkbox" role="switch" checked={checked} onChange={e => onChange(e.target.checked)} />
      <span className="track" />
      {label}
    </label>
  );
}

export interface SliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
  /** The text of the value; the number when not given. */
  text?: (value: number) => string;
}

export function Slider({ label, value, min, max, step, onChange, text = String }: SliderProps) {
  const id = useId();
  return (
    <div className="wk-slider">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        style={{ '--share': `${((value - min) / (max - min)) * 100}%` } as React.CSSProperties}
        onChange={e => onChange(Number(e.target.value))}
      />
      <output htmlFor={id}>{text(value)}</output>
    </div>
  );
}

/** One of a few choices, all in view. */
export function Segmented<T extends string>({ label, value, options, onChange }: SelectProps<T>) {
  const name = useId();
  return (
    // not a fieldset: Safari puts its legend on a line of its own
    <div className="wk-segmented" role="radiogroup" aria-labelledby={`${name}-label`}>
      <span id={`${name}-label`}>{label}</span>
      <div className="options">
        {options.map(o => (
          <label key={o.value} className={o.value === value ? 'on' : undefined}>
            <input type="radio" name={name} checked={o.value === value} onChange={() => onChange(o.value)} />
            {o.label}
          </label>
        ))}
      </div>
    </div>
  );
}
