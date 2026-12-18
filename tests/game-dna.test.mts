/**
 * @file tests/game-dna.test.mts
 * @description Unit tests for `awesome-os/cap-game-dna` catalog, Basket composer,
 * dynamic element notebook generator, Markdown notebook parser, and static Pages portal.
 */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  composeBasket,
  generateElementNotebookMarkdown,
  getElement,
  listCategories,
  listNotebooks,
  loadCatalog,
  parseMarkdownNotebook,
  renderGameDnaPortalHtml,
  searchElements,
} from '../src/index.mts';
import { capabilityManifest, createGameDnaCapability } from '../src/capability.mts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

test('loadCatalog loads all 128 Game DNA elements and verifies module files exist', () => {
  const catalog = loadCatalog();
  assert.equal(catalog.schemaVersion, 1);
  assert.equal(catalog.count, 128);
  assert.equal(catalog.elements.length, 128);

  const withModules = catalog.elements.filter((e) => e.module !== null);
  assert.ok(withModules.length >= 115, 'expected >= 115 standalone JS modules');
  for (const el of withModules) {
    assert.ok(
      existsSync(join(root, el.module!.file)),
      `missing module file ${el.module!.file}`,
    );
  }
});

test('listCategories and searchElements filter by category, query, and module availability', () => {
  const categories = listCategories();
  assert.ok(categories.length >= 10);

  const dmg = searchElements({ query: 'damage' });
  assert.ok(dmg.some((e) => e.id === 'damage-numbers'));

  const effects = searchElements({ category: 'Effects & feel', hasModule: true });
  assert.ok(effects.length >= 10);
  assert.ok(effects.every((e) => e.category === 'Effects & feel' && e.module !== null));
});

test('composeBasket validates elements, flags duplicate families / missing IDs, and builds prompt', () => {
  const good = composeBasket(['damage-numbers', 'hit-stop-shake', 'hit-sparks']);
  assert.equal(good.ok, true);
  assert.equal(good.elements.length, 3);
  assert.equal(good.modules.length, 3);
  assert.match(good.combinedPrompt, /Awesome-OS Game DNA Basket \(3 elements\)/);

  const bad = composeBasket(['damage-numbers', 'does-not-exist']);
  assert.equal(bad.ok, false);
  assert.ok(bad.warnings.some((w) => w.kind === 'missing-id'));
});

test('listNotebooks parses all 5 curated interactive Game DNA notebooks', () => {
  const notebooks = listNotebooks();
  assert.equal(notebooks.length, 5);
  for (const nb of notebooks) {
    assert.ok(nb.cells.some((c) => c.kind === 'markdown'));
    assert.ok(nb.cells.some((c) => c.kind === 'code' && c.mode === 'live-js'));
  }
});

test('generateElementNotebookMarkdown produces a valid interactive notebook for any element', () => {
  const el = getElement('bullet-patterns');
  assert.ok(el);
  const md = generateElementNotebookMarkdown(el);
  const parsed = parseMarkdownNotebook(el.id, `generated/${el.id}.md`, md);
  assert.match(parsed.title, /Bullet-pattern emitter/i);
  assert.ok(parsed.cells.some((c) => c.kind === 'code' && c.mode === 'live-js'));
  assert.ok(parsed.cells.some((c) => c.kind === 'code' && c.mode === 'server'));
});

test('createGameDnaCapability exposes manifest handlers and renders static HTML5 portal', () => {
  assert.equal(capabilityManifest.id, 'io.github.awesome-os.cap-game-dna');
  const cap = createGameDnaCapability();
  const nb = cap['gamedna.notebook']('vision-cones');
  assert.ok(nb && nb.slug === 'vision-cones');

  const html = cap['gamedna.renderPortal']();
  assert.match(html, /<!doctype html>/i);
  assert.match(html, /GAME_DNA_CATALOG/);
  assert.match(html, /loadGameDnaModule/);
  assert.match(html, /OsmiumCamera/);
});
