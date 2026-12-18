#!/usr/bin/env node
/**
 * @file scripts/build-pages.mts
 * @description Exports a 100% static GitHub Pages bundle for
 * `https://awesome-os.github.io/cap-game-dna/` (`dist/pages/index.html`,
 * `dist/pages/catalog.json`, `dist/pages/modules/*.js`, and `.nojekyll`).
 */
import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listNotebooks, loadCatalog, renderGameDnaPortalHtml } from '../src/index.mts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'dist', 'pages');
mkdirSync(outDir, { recursive: true });

const catalog = loadCatalog(join(root, 'catalog', 'elements.json'));
const notebooks = listNotebooks(join(root, 'notebooks'));
const html = renderGameDnaPortalHtml(notebooks, {
  title: 'Awesome-OS Game DNA — Interactive Notebook Lab',
  subtitle: `${catalog.count} Composable Game Mechanics · Powered by awesome-os/cap-notebook`,
  repoUrl: 'https://github.com/awesome-os/cap-game-dna',
  catalog,
});

writeFileSync(join(outDir, '.nojekyll'), '', 'utf8');
writeFileSync(join(outDir, 'index.html'), html, 'utf8');
writeFileSync(join(outDir, 'catalog.json'), JSON.stringify(catalog, null, 2) + '\n', 'utf8');

const modulesSrc = join(root, 'modules');
if (existsSync(modulesSrc)) {
  cpSync(modulesSrc, join(outDir, 'modules'), { recursive: true });
}

console.log(
  JSON.stringify({
    ok: true,
    outDir,
    notebooks: notebooks.length,
    elements: catalog.count,
    bytes: Buffer.byteLength(html, 'utf8'),
  }),
);
