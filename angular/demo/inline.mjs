// After `ng build demo`: folds dist/browser (script, styles, fonts, the files of another program) into one dist/single/index.html, and gzips it.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { constants, gzipSync } from 'node:zlib';

const browser = new URL('dist/browser/', import.meta.url);
const single = new URL('dist/single/', import.meta.url);
const text = href => readFileSync(new URL(href, browser), 'utf8');
const dataUri = (href, type) => `data:${type};base64,${readFileSync(new URL(href, browser)).toString('base64')}`;

/** Fails when there is nothing to replace: the page would then still need a second file. */
function replace(from, pattern, by) {
  const to = from.replace(pattern, by);
  if (to === from) throw new Error(`nothing matches ${pattern}`);
  return to;
}

// every browser that runs the demo reads woff2, so the woff copies stay out
const styles = href => replace(
  replace(text(href), /,\s*url\([^)]+\.woff"?\)\s*format\(["']?woff["']?\)/g, ''),
  /url\("?(\.\/media\/[^")]+\.woff2)"?\)/g, (_, font) => `url("${dataUri(font, 'font/woff2')}")`);

// "</script" would end the element early; in JavaScript "<\/script" means the same
const script = src => ['docx', 'xlsx', 'pptx']
  .map(type => `from-another-program.${type}`)
  .reduce((code, name) => replace(code, name, () => dataUri(name, 'application/octet-stream')), text(src))
  .replace(/<\/script/gi, '<\\/script');

let html = text('index.html');
html = replace(html, /<base [^>]*>/, '');
// the styles that Angular repeats in the page for a faster first paint
html = replace(html, /<style>[\s\S]*?<\/style>/, '');
html = html.replace(/<noscript>.*?<\/noscript>/gs, '');
html = replace(html, /<link rel="stylesheet" href="([^"]+)"[^>]*>/, (_, href) => `<style>${styles(href)}</style>`);
html = replace(html, /<script src="([^"]+)" type="module"><\/script>/, (_, src) => `<script type="module">${script(src)}</script>`);

const zipped = gzipSync(html, { level: constants.Z_BEST_COMPRESSION });
mkdirSync(single, { recursive: true });
writeFileSync(new URL('index.html', single), html);
writeFileSync(new URL('index.html.gz', single), zipped);
console.log(`demo/dist/single/index.html: ${Math.round(Buffer.byteLength(html) / 1024)} KB, ${Math.round(zipped.length / 1024)} KB gzipped`);
