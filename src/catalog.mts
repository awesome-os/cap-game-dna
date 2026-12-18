/**
 * @file src/catalog.mts
 * @description Clean, zero-dependency TypeScript catalog & Basket composer for
 * Awesome-OS Game DNA (`io.github.awesome-os.cap-game-dna`).
 *
 * Loads the 128 composable game mechanics extracted from `lucemia/game-dna`,
 * supports category/family/full-text search, compatibility checking for multi-element
 * baskets, and dynamic Markdown notebook generation for our `cap-notebook` engine.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface GameDnaParam {
  key: string;
  label: string;
  type: string;
  min?: number;
  max?: number;
  step?: number;
  options?: string[];
  default?: unknown;
}

export interface GameDnaVariant {
  name: string;
  params: Record<string, unknown>;
}

export interface GameDnaModuleRef {
  file: string;
  global: string | null;
  version: string;
}

export interface GameDnaInterfaces {
  time?: string;
  coords?: string;
  layer?: string;
  needs?: string[];
  provides?: string[];
}

export interface GameDnaElement {
  id: string;
  code: string;
  name: string;
  category: string;
  family: string;
  oneLiner: string;
  fits: string[];
  notFor: string[];
  interfaces: GameDnaInterfaces;
  params: GameDnaParam[];
  variants: GameDnaVariant[];
  module: GameDnaModuleRef | null;
  prompt: string;
}

export interface GameDnaCatalog {
  schemaVersion: number;
  upstream: string;
  count: number;
  elements: GameDnaElement[];
}

export interface ElementSearchFilter {
  query?: string;
  category?: string;
  family?: string;
  hasModule?: boolean;
}

export interface BasketWarning {
  kind: 'missing-id' | 'duplicate-family' | 'coord-mismatch';
  message: string;
  elementIds: string[];
}

export interface BasketComposition {
  ok: boolean;
  elements: GameDnaElement[];
  modules: GameDnaModuleRef[];
  warnings: BasketWarning[];
  combinedPrompt: string;
}

const DEFAULT_CATALOG_PATH = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  'catalog',
  'elements.json',
);

let cachedCatalog: GameDnaCatalog | null = null;

/**
 * Loads the structured Game DNA catalog (`catalog/elements.json`).
 */
export function loadCatalog(catalogPath: string = DEFAULT_CATALOG_PATH): GameDnaCatalog {
  if (catalogPath === DEFAULT_CATALOG_PATH && cachedCatalog) {
    return cachedCatalog;
  }
  const raw = readFileSync(catalogPath, 'utf8');
  const parsed = JSON.parse(raw) as GameDnaCatalog;
  if (catalogPath === DEFAULT_CATALOG_PATH) {
    cachedCatalog = parsed;
  }
  return parsed;
}

/**
 * Returns all unique top-level categories with their element counts.
 */
export function listCategories(
  catalog: GameDnaCatalog = loadCatalog(),
): Array<{ category: string; count: number }> {
  const counts = new Map<string, number>();
  for (const el of catalog.elements) {
    counts.set(el.category, (counts.get(el.category) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([category, count]) => ({ category, count }))
    .sort((a, b) => b.count - a.count || a.category.localeCompare(b.category));
}

/**
 * Looks up a single Game DNA element by its slug `id`.
 */
export function getElement(
  id: string,
  catalog: GameDnaCatalog = loadCatalog(),
): GameDnaElement | undefined {
  return catalog.elements.find((el) => el.id === id);
}

/**
 * Searches and filters Game DNA elements by text query, category, family, or module availability.
 */
export function searchElements(
  filter: ElementSearchFilter = {},
  catalog: GameDnaCatalog = loadCatalog(),
): GameDnaElement[] {
  const q = filter.query?.trim().toLowerCase() ?? '';
  const cat = filter.category?.trim().toLowerCase() ?? '';
  const fam = filter.family?.trim().toLowerCase() ?? '';

  return catalog.elements.filter((el) => {
    if (cat && el.category.toLowerCase() !== cat) return false;
    if (fam && el.family.toLowerCase() !== fam) return false;
    if (filter.hasModule === true && !el.module) return false;
    if (filter.hasModule === false && el.module) return false;
    if (q) {
      const hay = [
        el.id,
        el.code,
        el.name,
        el.category,
        el.family,
        el.oneLiner,
        ...el.fits,
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

/**
 * Composes multiple Game DNA elements into a validated Basket with compatibility checks,
 * deduplicated runtime module list, and a combined coding-agent integration prompt.
 */
export function composeBasket(
  elementIds: readonly string[],
  catalog: GameDnaCatalog = loadCatalog(),
): BasketComposition {
  const uniqueIds = [...new Set(elementIds.map((s) => s.trim()).filter(Boolean))];
  const elements: GameDnaElement[] = [];
  const warnings: BasketWarning[] = [];

  for (const id of uniqueIds) {
    const found = getElement(id, catalog);
    if (!found) {
      warnings.push({
        kind: 'missing-id',
        message: `Element "${id}" does not exist in the Game DNA catalog.`,
        elementIds: [id],
      });
    } else {
      elements.push(found);
    }
  }

  // Check for overlapping families (e.g., two competing damage-number systems)
  const byFamily = new Map<string, string[]>();
  for (const el of elements) {
    const list = byFamily.get(el.family) ?? [];
    list.push(el.id);
    byFamily.set(el.family, list);
  }
  for (const [family, ids] of byFamily.entries()) {
    if (ids.length > 1) {
      warnings.push({
        kind: 'duplicate-family',
        message: `Multiple elements share family "${family}" (${ids.join(', ')}); verify they do not compete on the same hook.`,
        elementIds: ids,
      });
    }
  }

  // Check 2D vs 3D coordinate mismatch
  const coords = new Set(
    elements
      .map((e) => e.interfaces.coords)
      .filter((c): c is string => Boolean(c && c !== 'any')),
  );
  if (coords.has('3d') && (coords.has('side') || coords.has('top-down'))) {
    warnings.push({
      kind: 'coord-mismatch',
      message: `Basket mixes 3D and 2D coordinate systems (${[...coords].join(', ')}); project screen anchors explicitly.`,
      elementIds: elements.map((e) => e.id),
    });
  }

  const modules = elements
    .map((e) => e.module)
    .filter((m): m is GameDnaModuleRef => m !== null);

  const lines: string[] = [
    `# Awesome-OS Game DNA Basket (${elements.length} element${elements.length === 1 ? '' : 's'})`,
    '',
    'Wire the following Awesome-OS Game DNA capability modules into the target game cleanly:',
    '',
  ];
  for (const el of elements) {
    lines.push(`## ${el.name} (\`${el.id}\` · ${el.category})`);
    lines.push(`- **Summary:** ${el.oneLiner}`);
    if (el.module) {
      lines.push(
        `- **Module:** \`${el.module.file}\` (global: \`${el.module.global ?? 'none'}\`)`,
      );
    }
    if (el.interfaces.needs?.length) {
      lines.push(`- **Needs:** ${el.interfaces.needs.join('; ')}`);
    }
    if (el.interfaces.provides?.length) {
      lines.push(`- **Provides:** ${el.interfaces.provides.join('; ')}`);
    }
    lines.push('');
  }

  return {
    ok: warnings.every((w) => w.kind !== 'missing-id'),
    elements,
    modules,
    warnings,
    combinedPrompt: lines.join('\n').trim() + '\n',
  };
}

/**
 * Generates an interactive `cap-notebook` Markdown document for any Game DNA element,
 * complete with a live browser preview cell and a Node.js capability inspection cell.
 */
export function generateElementNotebookMarkdown(element: GameDnaElement): string {
  const defaultParams: Record<string, unknown> = {};
  for (const p of element.params) {
    defaultParams[p.key] = p.default;
  }
  const moduleLine = element.module
    ? `\`${element.module.file}\` (global \`${element.module.global ?? 'module'}\`)`
    : 'Prompt-only / procedural pattern (no standalone JS module)';

  return [
    `# ${element.name} (\`${element.id}\`)`,
    '',
    `**Category:** ${element.category} · **Family:** \`${element.family}\` · **Code:** \`${element.code || element.id}\``,
    '',
    element.oneLiner,
    '',
    `## Module & Interfaces`,
    '',
    `- **Runtime Module:** ${moduleLine}`,
    `- **Time / Coords / Layer:** \`${element.interfaces.time ?? 'realtime'}\` / \`${element.interfaces.coords ?? 'any'}\` / \`${element.interfaces.layer ?? 'fx'}\``,
    ...(element.fits.length ? [`- **Best Fits:** ${element.fits.join(', ')}`] : []),
    '',
    `## Interactive Parameter Inspector`,
    '',
    '```js live title="Inspect & Tweak Element Parameters"',
    `const spec = ${JSON.stringify({ id: element.id, name: element.name, category: element.category, params: defaultParams, module: element.module }, null, 2)};`,
    `root.innerHTML = '<div style="font-family:ui-monospace,Consolas,monospace;font-size:12px;color:#e2e8f0">' +`,
    `  '<strong style="color:#38bdf8">' + spec.name + '</strong> (' + spec.id + ')<br/>' +`,
    `  '<pre style="margin-top:8px;color:#94a3b8">' + JSON.stringify(spec.params, null, 2) + '</pre></div>';`,
    `log('Loaded Game DNA element:', spec.id, 'with', Object.keys(spec.params).length, 'tunable params.');`,
    '```',
    '',
    `## Capability Integration Check`,
    '',
    '```ts server title="Verify Element via Awesome-OS Capability"',
    `import { createGameDnaCapability } from './src/capability.mts';`,
    `const cap = createGameDnaCapability();`,
    `const basket = cap['gamedna.composeBasket'](['${element.id}']);`,
    `console.log({ ok: basket.ok, modules: basket.modules.length, warnings: basket.warnings.length });`,
    '```',
    '',
  ].join('\n');
}
