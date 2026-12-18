/**
 * @file src/capability.mts
 * @description Native Capability entrypoint (`io.github.awesome-os.cap-game-dna`).
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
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
  type ElementSearchFilter,
  type GameDnaPortalOptions,
  type ParsedNotebook,
} from './index.mts';

export {
  composeBasket,
  generateElementNotebookMarkdown,
  getElement,
  listCategories,
  listNotebooks,
  loadCatalog,
  parseMarkdownNotebook,
  renderGameDnaPortalHtml,
  searchElements,
  type ElementSearchFilter,
  type GameDnaPortalOptions,
  type ParsedNotebook,
};

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

export const capabilityManifest = JSON.parse(
  readFileSync(join(root, 'manifest.json'), 'utf8'),
) as Record<string, unknown>;

export function createGameDnaCapability() {
  return {
    'gamedna.list': (filter?: ElementSearchFilter) => searchElements(filter),
    'gamedna.get': (id: string) => getElement(id),
    'gamedna.categories': () => listCategories(),
    'gamedna.composeBasket': (ids: readonly string[]) => composeBasket(ids),
    'gamedna.notebook': (id: string) => {
      const el = getElement(id);
      if (!el) return null;
      const md = generateElementNotebookMarkdown(el);
      return parseMarkdownNotebook(el.id, `generated/${el.id}.md`, md);
    },
    'gamedna.renderPortal': (
      notebooks?: readonly ParsedNotebook[],
      options?: GameDnaPortalOptions,
    ) => renderGameDnaPortalHtml(notebooks ?? listNotebooks(), options),
  };
}
