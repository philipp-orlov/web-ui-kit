// Copyright (c) 2026 Philipp Orlov

// Excel's number formats: what a value looks like, and which value and format a typed text means.

import { formatNumber } from '../format/format';
import { Scalar } from './model';

const DAY = 86400000;
const EPOCH = Date.UTC(1899, 11, 30);
export const toSerial = (utc: number): number => (utc - EPOCH) / DAY;
/** The UTC date of a day number, rounded to the millisecond. */
export const fromSerial = (serial: number): Date => new Date(Math.round(serial * DAY) + EPOCH);
/** The time on the clock of this computer. */
export const nowSerial = (): number => {
  const d = new Date();
  return toSerial(d.getTime() - d.getTimezoneOffset() * 60000);
};

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const COLORS: Record<string, string> = { black: '#000000', blue: '#0000ff', cyan: '#00ffff', green: '#00b050', magenta: '#ff00ff', red: '#ff0000', white: '#ffffff', yellow: '#ffff00' };

const pad = (n: number, width = 2): string => String(n).padStart(width, '0');

/** Rounded as on paper: 1.005 is 1.01, though the computer keeps a little less than 1.005. */
export function round(value: number, digits: number): number {
  if (!Number.isFinite(value) || Math.abs(value) >= 1e21) return value;
  const shift = (v: number, by: number): number => {
    const [m, e = '0'] = String(v).split('e');
    return +`${m}e${+e + by}`;
  };
  return Math.sign(value) * shift(Math.round(shift(Math.abs(value), digits)), -digits);
}

/** Up to 11 digits, and a power of ten for what would be longer. */
export function general(value: number): string {
  if (value === 0) return '0';
  const size = Math.abs(value);
  if (size >= 1e15 || size < 1e-9) return value.toExponential(5).replace(/\.?0+e/, 'e').replace(/e([+-])(\d)$/, 'E$10$2').replace('e', 'E');
  return String(Number(value.toPrecision(size >= 1e11 ? 15 : 11))).replace(/e.*/, m => m.toUpperCase());
}

/** The parts between semicolons; those inside quotes and brackets do not count. */
const sections = (code: string): string[] => code.match(/(?:"[^"]*"|\\.|\[[^\]]*\]|[^;])+|(?<=;)(?=;|$)|^(?=;)/g) ?? [''];
const bare = (code: string): string => code.replace(/"[^"]*"|\\.|\[(?!h+\]|m+\]|s+\])[^\]]*\]|_.|\*./gi, '');

export const isDateFormat = (code: string | undefined): boolean => !!code && !/general/i.test(code) && /[ymdhs]/i.test(bare(sections(code)[0]).replace(/e[+-]/gi, ''));

function formatDate(serial: number, code: string): string {
  const date = fromSerial(serial);
  const half = /am\/pm|a\/p/i.test(code);
  const hours = date.getUTCHours();
  const pieces = code.match(/"[^"]*"|\\.|\[[^\]]*\]|am\/pm|a\/p|y+|m+|d+|h+|s+(?:\.0+)?|_.|\*.|[^]/gi) ?? [];
  // m is the minutes after hours and before seconds, and else the month
  const kind = (i: number, step: number): string => {
    for (let j = i + step; j >= 0 && j < pieces.length; j += step) if (/^\[?[ymdhs]/i.test(pieces[j])) return pieces[j].replace('[', '')[0].toLowerCase();
    return '';
  };
  return pieces.map((p, i) => {
    if (/^\[h+\]$/i.test(p)) return String(Math.floor(serial * 24 + 1e-9));
    if (p[0] === '[') return '';
    if (p[0] === '"') return p.slice(1, -1);
    if (p[0] === '\\') return p[1];
    if (p[0] === '_') return ' ';
    if (p[0] === '*' && p.length > 1) return '';
    const n = p.length;
    if (/^am\/pm$/i.test(p)) return hours < 12 ? 'AM' : 'PM';
    if (/^a\/p$/i.test(p)) return hours < 12 ? 'A' : 'P';
    switch (p[0].toLowerCase()) {
      case 'y': return n > 2 ? pad(date.getUTCFullYear(), 4) : pad(date.getUTCFullYear() % 100);
      case 'd': return n > 3 ? DAYS[date.getUTCDay()] : n === 3 ? DAYS[date.getUTCDay()].slice(0, 3) : pad(date.getUTCDate(), n);
      case 'h': return pad(half ? hours % 12 || 12 : hours, Math.min(n, 2));
      case 's': return pad(date.getUTCSeconds(), /^s(?!s)/i.test(p) ? 1 : 2) + (p.includes('.') ? (date.getUTCMilliseconds() / 1000).toFixed(p.length - p.indexOf('.') - 1).slice(1) : '');
      case 'm':
        if (n < 3 && (kind(i, -1) === 'h' || kind(i, 1) === 's')) return pad(date.getUTCMinutes(), n);
        return n > 3 ? MONTHS[date.getUTCMonth()] : n === 3 ? MONTHS[date.getUTCMonth()].slice(0, 3) : pad(date.getUTCMonth() + 1, n);
      default: return p;
    }
  }).join('');
}

function formatDigits(value: number, code: string): string {
  const pieces = code.match(/"[^"]*"|\\.|\[[^\]]*\]|_.|\*.|e[+-]0+|[#0?][#0?,]*(?:\.[#0?]*)?,*|\.[#0?]+|[^]/gi) ?? [];
  const literal = (p: string): string => {
    if (p[0] === '[') return /^\[\$([^\]-]*)/.exec(p)?.[1] ?? '';
    if (p[0] === '"') return p.slice(1, -1);
    if (p[0] === '\\') return p[1] ?? '';
    if (p[0] === '_') return ' ';
    return p[0] === '*' && p.length > 1 ? '' : p;
  };
  const at = pieces.findIndex(p => /^[#0?.][#0?,.]*$/.test(p) && /[#0?]/.test(p));
  if (at < 0) return pieces.map(literal).join('');
  const digits = pieces[at].replace(/\?/g, '#');
  const decimals = digits.includes('.') ? digits.split('.')[1].replace(/,/g, '').length : 0;
  const power = pieces.findIndex(p => /^e[+-]/i.test(p));
  if (power >= 0) {
    const [m, e] = value.toExponential(decimals).split('e');
    return pieces.map((p, i) => (i === at ? m : i === power ? `E${+e < 0 ? '-' : p[1] === '+' ? '+' : ''}${pad(Math.abs(+e), p.length - 2)}` : literal(p))).join('');
  }
  const thousands = /,+$/.exec(digits)?.[0].length ?? 0;
  const percent = pieces.filter(p => p === '%').length;
  const scaled = round(value * 100 ** percent / 1000 ** thousands, decimals);
  return pieces.map((p, i) => (i === at ? formatNumber(scaled, digits.replace(/,+$/, '').replace(/,(?=\.)/, '')) || '0' : literal(p))).join('');
}

/** A value as it is shown, with the color that the format asks for. */
export function formatCell(value: Scalar | null, code = 'General'): { text: string; color?: string } {
  if (value === null) return { text: '' };
  if (typeof value === 'boolean') return { text: value ? 'TRUE' : 'FALSE' };
  const parts = sections(code);
  if (typeof value === 'string') return { text: parts.length > 3 ? parts[3].replace(/"([^"]*)"/g, '$1').replace('@', () => value) : value };
  const part = value < 0 && parts.length > 1 ? 1 : value === 0 && parts.length > 2 ? 2 : 0;
  const section = parts[part];
  const color = COLORS[/^\s*\[(\w+)\]/.exec(section)?.[1].toLowerCase() ?? ''];
  const looks = bare(section).trim();
  // a fraction (# ?/?) is shown as an ordinary number
  if (looks === '@' || /^general$/i.test(looks) || /[?#0]\s*\/\s*[?#0\d]/.test(looks)) return { text: general(value), color };
  if (isDateFormat(section)) return { text: value < 0 ? '#####' : formatDate(value, section), color };
  // the part for negative numbers draws its own sign
  const text = formatDigits(Math.abs(value), section);
  return { text: value < 0 && part === 0 && /[1-9]/.test(text) ? `-${text}` : text, color };
}

// ---- typed text ----

const year = (y: string): number => (y.length > 2 ? +y : +y < 30 ? 2000 + +y : 1900 + +y);

function parseDate(text: string): number | null {
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
  let parts = m && [+m[1], +m[2], +m[3]];
  if (!parts && (m = /^(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})$/.exec(text))) parts = [year(m[3]), +m[1], +m[2]];
  if (!parts) {
    m = /^(\d{1,2})[ -]([a-z]{3,9})[ -](\d{4}|\d{2})$/i.exec(text) ?? /^([a-z]{3,9}) (\d{1,2}),? (\d{4})$/i.exec(text);
    if (!m) return null;
    const [word, day] = /^\d/.test(m[1]) ? [m[2], m[1]] : [m[1], m[2]];
    const month = MONTHS.findIndex(name => name.toLowerCase().startsWith(word.toLowerCase()));
    if (month < 0) return null;
    parts = [year(m[3]), month + 1, +day];
  }
  const [y, month, day] = parts;
  const date = new Date(Date.UTC(y, month - 1, day));
  return y >= 1900 && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? toSerial(date.getTime()) : null;
}

function parseTime(text: string): number | null {
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*([ap])m)?$/i.exec(text);
  if (!m || +m[2] > 59 || +(m[3] ?? 0) > 59 || +m[1] > (m[4] ? 12 : 23)) return null;
  const hours = m[4] ? (+m[1] % 12) + (/p/i.test(m[4]) ? 12 : 0) : +m[1];
  return (hours * 3600 + +m[2] * 60 + +(m[3] ?? 0)) / 86400;
}

/** The value of a typed text, and the format that it was typed in. Text that starts with an apostrophe stays text. */
export function parseInput(typed: string): { value: Scalar; format?: string } {
  if (typed.startsWith("'")) return { value: typed.slice(1) };
  const text = typed.trim();
  if (/^(true|false)$/i.test(text)) return { value: /^t/i.test(text) };
  const m = /^([-+]?)([$€£¥]?)([-+]?)(\d{1,3}(?:,\d{3})+|\d+)?(\.\d*)?(e[+-]?\d+)?(\s*%)?$/i.exec(text);
  if (m && (m[4] || (m[5]?.length ?? 0) > 1) && !(m[1] && m[3])) {
    const [, sign, currency, inner, whole = '0', fraction = '', power = '', percent] = m;
    const number = +(whole.replace(/,/g, '') + fraction + power) * ((sign || inner) === '-' ? -1 : 1);
    const digits = fraction.length > 1 ? '.' + '0'.repeat(fraction.length - 1) : '';
    const format = percent ? `0${digits}%` : currency ? `${currency}#,##0${digits && '.00'}` : power ? '0.00E+00' : whole.includes(',') ? `#,##0${digits}` : undefined;
    return { value: percent ? round(number / 100, 15) : number, format };
  }
  const date = parseDate(text);
  if (date !== null) return { value: date, format: 'yyyy-mm-dd' };
  const time = parseTime(text);
  if (time !== null) return { value: time, format: /m$/i.test(text) ? 'h:mm AM/PM' : 'h:mm' };
  const both = /^(\S+)[ T](\d.*)$/.exec(text);
  const [day, clock] = both ? [parseDate(both[1]), parseTime(both[2])] : [null, null];
  if (day !== null && clock !== null) return { value: day + clock, format: 'yyyy-mm-dd h:mm' };
  return { value: typed };
}

/** A value as it is edited: all its digits, a date as a date. */
export function editText(value: Scalar | null, code?: string): string {
  if (typeof value === 'number') {
    if (isDateFormat(code)) return formatCell(value, value < 1 ? 'h:mm:ss' : value % 1 ? 'yyyy-mm-dd h:mm:ss' : 'yyyy-mm-dd').text;
    if (bare(code ?? '').includes('%')) return `${round(value * 100, 13)}%`;
    return String(value);
  }
  if (typeof value === 'string') return typeof parseInput(value).value !== 'string' || /^['=]/.test(value) ? `'${value}` : value;
  return value === null ? '' : value ? 'TRUE' : 'FALSE';
}
