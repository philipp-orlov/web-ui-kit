// Builds @web-ui-kit/react: one ES module per entry point (shared code in chunks), the .d.ts files from tsc, and one
// stylesheet. React and the core stay imports, so that an app has one copy of each.
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { build } from 'esbuild';

const entries = ['charts', 'controls', 'data-grid', 'graph', 'split', 'theme'];

rmSync('dist', { recursive: true, force: true });
await build({
  entryPoints: Object.fromEntries(entries.map(e => [`${e}/index`, `src/${e}/index.ts`])),
  outdir: 'dist',
  bundle: true,
  splitting: true,
  format: 'esm',
  target: 'es2022',
  platform: 'browser',
  jsx: 'automatic',
  sourcemap: true,
  chunkNames: 'chunks/[name]-[hash]',
  external: ['react', 'react-dom', 'react/jsx-runtime', '@web-ui-kit/core/*'],
  logLevel: 'warning',
});
writeFileSync('dist/styles.css', ['theme', 'components'].map(f => readFileSync(`src/styles/${f}.css`, 'utf8')).join('\n'));
execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.build.json'], { stdio: 'inherit' });
console.log('built dist/');
