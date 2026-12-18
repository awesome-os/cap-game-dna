# 01 — Game DNA Catalog & Basket Composer

Explore all **128 composable Game DNA elements** (`awesome-os/cap-game-dna`), filter by category, pick elements into a **Basket**, and generate a combined coding-agent integration prompt right inside this live notebook cell.

## 1. Interactive Catalog Explorer & Live Basket

Search any mechanic (e.g. `damage`, `bullet`, `vision`, `cloth`, `kart`), click **+ Basket**, and copy the generated Awesome-OS integration prompt:

```js live title="Interactive 128-Element Catalog & Basket Composer"
const categories = ['All', ...new Set(GAME_DNA_CATALOG.map((e) => e.category))].sort();
const basket = new Set(['damage-numbers', 'hit-stop-shake', 'hit-sparks']);

root.innerHTML = `
  <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px">
    <input id="q" placeholder="Search 128 elements (e.g. damage, bullet, vision, cloth)..." style="flex:1;min-width:200px;background:#0f172a;color:#f8fafc;border:1px solid #334155;border-radius:8px;padding:7px 11px;font-size:13px;outline:none" />
    <select id="cat" style="background:#0f172a;color:#f8fafc;border:1px solid #334155;border-radius:8px;padding:7px 10px;font-size:13px">
      ${categories.map((c) => '<option value="' + c + '">' + c + '</option>').join('')}
    </select>
  </div>
  <div id="stats" style="font-size:12px;color:#94a3b8;margin-bottom:8px"></div>
  <div id="grid" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:8px;max-height:280px;overflow:auto;padding-right:4px"></div>
  <div style="margin-top:12px;padding-top:12px;border-top:1px solid #1e293b">
    <div style="font-size:12px;font-weight:700;color:#38bdf8;margin-bottom:6px">Active Basket (<span id="bcount">0</span>)</div>
    <pre id="bprompt" style="background:#040914;border:1px solid #1e293b;border-radius:8px;padding:10px;font-size:11.5px;color:#cbd5e1;white-space:pre-wrap;max-height:170px;overflow:auto"></pre>
  </div>
`;

const qEl = root.querySelector('#q');
const catEl = root.querySelector('#cat');
const gridEl = root.querySelector('#grid');
const statsEl = root.querySelector('#stats');
const bCountEl = root.querySelector('#bcount');
const bPromptEl = root.querySelector('#bprompt');

function renderBasket() {
  const items = GAME_DNA_CATALOG.filter((e) => basket.has(e.id));
  bCountEl.textContent = String(items.length);
  bPromptEl.textContent = items.length === 0
    ? 'Click "+ Basket" on any element above to compose an agent prompt.'
    : 'Wire these Awesome-OS Game DNA capabilities into my game:\n\n' +
      items.map((e) => '- ' + e.name + ' (' + e.id + '): ' + (e.module ? e.module.file + ' [' + (e.module.global || 'module') + ']' : 'prompt pattern')).join('\n');
}

function renderGrid() {
  const q = qEl.value.trim().toLowerCase();
  const cat = catEl.value;
  const list = GAME_DNA_CATALOG.filter((e) => {
    if (cat !== 'All' && e.category !== cat) return false;
    if (!q) return true;
    return (e.id + ' ' + e.name + ' ' + e.category + ' ' + e.oneLiner).toLowerCase().includes(q);
  });
  statsEl.textContent = 'Showing ' + list.length + ' of ' + GAME_DNA_CATALOG.length + ' elements (' +
    list.filter((e) => e.module).length + ' with standalone JS modules)';
  gridEl.innerHTML = list.slice(0, 60).map((e) => {
    const active = basket.has(e.id);
    return '<div style="background:#0f172a;border:1px solid ' + (active ? '#38bdf8' : '#1e293b') + ';border-radius:8px;padding:9px;display:flex;flex-direction:column;gap:5px">' +
      '<div style="display:flex;justify-content:space-between;align-items:center;gap:6px">' +
      '<strong style="font-size:12.5px;color:#f8fafc">' + e.name + '</strong>' +
      '<button data-id="' + e.id + '" style="background:' + (active ? '#0284c7' : '#1e293b') + ';color:#fff;border:0;border-radius:5px;padding:2px 7px;font-size:11px;cursor:pointer">' + (active ? '✓ In' : '+ Basket') + '</button>' +
      '</div>' +
      '<div style="font-size:10.5px;color:#38bdf8">' + e.category + ' · <code>' + e.id + '</code></div>' +
      '<div style="font-size:11.5px;color:#94a3b8;line-height:1.35">' + e.oneLiner.slice(0, 110) + (e.oneLiner.length > 110 ? '…' : '') + '</div>' +
      '</div>';
  }).join('');
  gridEl.querySelectorAll('button[data-id]').forEach((btn) => {
    btn.onclick = () => {
      const id = btn.getAttribute('data-id');
      if (basket.has(id)) basket.delete(id); else basket.add(id);
      renderGrid();
      renderBasket();
    };
  });
}

qEl.oninput = renderGrid;
catEl.onchange = renderGrid;
renderGrid();
renderBasket();
log('Catalog loaded:', GAME_DNA_CATALOG.length, 'elements across', categories.length - 1, 'categories.');
```

## 2. Node.js Capability API Reference

```ts server title="Query & Compose Baskets via createGameDnaCapability()"
import { createGameDnaCapability } from './src/capability.mts';

const cap = createGameDnaCapability();
const categories = cap['gamedna.categories']();
const basket = cap['gamedna.composeBasket'](['damage-numbers', 'hit-stop-shake', 'bullet-patterns']);

console.log({
  categories: categories.length,
  basketOk: basket.ok,
  modules: basket.modules.map((m) => m.file),
  warnings: basket.warnings,
});
```
