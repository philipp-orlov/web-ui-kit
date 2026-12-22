// Copyright (c) 2026 Philipp Orlov

// Cells as text on the clipboard: tabs between columns, quotes around what has tabs, quotes or line breaks.

const field = (text: string): string => (/["\t\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);
export const toTsv = (rows: string[][]): string => rows.map(r => r.map(field).join('\t')).join('\n');

export function parseTsv(text: string): string[][] {
  const rows: string[][] = [[]];
  const rule = /(?:"((?:[^"]|"")*)"(?=[\t\r\n]|$)|([^\t\r\n]*))(\t|\r\n|\n|\r|$)/y;
  const body = text.replace(/(\r\n|\n|\r)$/, '');
  for (;;) {
    const m = rule.exec(body)!;
    rows[rows.length - 1].push(m[1] !== undefined ? m[1].replace(/""/g, '"') : m[2]);
    if (m[3] === '') return rows;
    if (m[3] !== '\t') rows.push([]);
  }
}
