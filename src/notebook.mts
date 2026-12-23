/**
 * @file src/notebook.mts
 * @description Awesome-OS Interactive Markdown Notebook engine for `cap-game-dna`
 * (aligned with `awesome-os/cap-notebook`).
 *
 * Parses Markdown notebooks containing:
 *   - ` ```js live ` / ` ```html live ` -> Browser-executable interactive visual cells
 *   - ` ```ts server ` / ` ```js server ` -> Node.js capability section cells
 *   - All other fences -> Static code cells
 *
 * Also renders a 100% static, self-contained HTML5 Notebook Portal with live
 * Game DNA catalog search, dynamic per-element notebook generation, Basket
 * composer, `OsmiumCamera`, and dynamic `./modules/<id>.js` module loader.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCatalog, type GameDnaCatalog } from './catalog.mts';

export type NotebookCellKind = 'markdown' | 'code';
export type CodeExecMode = 'live-js' | 'live-html' | 'server' | 'static';

export interface MarkdownCell {
  id: string;
  kind: 'markdown';
  markdown: string;
  html: string;
}

export interface CodeCell {
  id: string;
  kind: 'code';
  lang: string;
  mode: CodeExecMode;
  title?: string;
  code: string;
}

export type NotebookCell = MarkdownCell | CodeCell;

export interface ParsedNotebook {
  slug: string;
  file: string;
  title: string;
  cells: NotebookCell[];
}

export interface GameDnaPortalOptions {
  title?: string;
  subtitle?: string;
  repoUrl?: string;
  catalog?: GameDnaCatalog;
}

const DEFAULT_NOTEBOOKS_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  'notebooks',
);

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeHtmlAttr(s: string): string {
  return escapeHtml(s).replace(/"/g, '&quot;');
}

function inlineMd(text: string): string {
  return escapeHtml(text)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>');
}

function serializeForInlineScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function renderMarkdownToHtml(md: string): string {
  const lines = md.split(/\r?\n/);
  const out: string[] = [];
  let inList = false;

  const closeList = () => {
    if (inList) {
      out.push('</ul>');
      inList = false;
    }
  };

  for (const raw of lines) {
    const line = raw.trim();
    if (line.length === 0) {
      closeList();
      continue;
    }
    const h = line.match(/^(#{1,4})\s+(.+)$/);
    if (h) {
      closeList();
      const level = h[1]!.length;
      out.push(`<h${level}>${inlineMd(h[2]!)}</h${level}>`);
      continue;
    }
    const li = line.match(/^[-*]\s+(.+)$/);
    if (li) {
      if (!inList) {
        out.push('<ul>');
        inList = true;
      }
      out.push(`<li>${inlineMd(li[1]!)}</li>`);
      continue;
    }
    closeList();
    out.push(`<p>${inlineMd(line)}</p>`);
  }
  closeList();
  return out.join('\n');
}

export function parseMarkdownNotebook(
  slug: string,
  file: string,
  content: string,
): ParsedNotebook {
  const lines = content.split(/\r?\n/);
  const cells: NotebookCell[] = [];
  let mdBuf: string[] = [];
  let title = slug;
  let cellSeq = 1;

  const flushMd = () => {
    const joined = mdBuf.join('\n').trim();
    mdBuf = [];
    if (joined.length === 0) return;
    const h1 = joined.match(/^#\s+(.+)$/m);
    if (h1 && title === slug) {
      title = h1[1]!.trim();
    }
    cells.push({
      id: `cell-${cellSeq++}`,
      kind: 'markdown',
      markdown: joined,
      html: renderMarkdownToHtml(joined),
    });
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    const fence = line.match(/^```(\w+)?(.*)$/);
    if (!fence) {
      mdBuf.push(line);
      i++;
      continue;
    }

    flushMd();
    const lang = (fence[1] ?? 'text').toLowerCase();
    const meta = (fence[2] ?? '').trim();
    const codeLines: string[] = [];
    i++;
    while (i < lines.length && !lines[i]!.startsWith('```')) {
      codeLines.push(lines[i]!);
      i++;
    }
    i++; // consume closing ```

    let mode: CodeExecMode = 'static';
    if (/\blive\b/.test(meta)) {
      mode = lang === 'html' ? 'live-html' : 'live-js';
    } else if (/\bserver\b/.test(meta)) {
      mode = 'server';
    }

    const titleMatch = meta.match(/title="([^"]+)"/);
    cells.push({
      id: `cell-${cellSeq++}`,
      kind: 'code',
      lang,
      mode,
      title: titleMatch?.[1],
      code: codeLines.join('\n'),
    });
  }

  flushMd();
  return { slug, file, title, cells };
}

/**
 * Lists and parses all `*.md` notebooks from `notebooksDir`, sorted alphabetically.
 */
export function listNotebooks(
  notebooksDir: string = DEFAULT_NOTEBOOKS_DIR,
): ParsedNotebook[] {
  const entries = readdirSync(notebooksDir)
    .filter((name) => name.endsWith('.md'))
    .sort();

  return entries.map((name) => {
    const full = join(notebooksDir, name);
    const content = readFileSync(full, 'utf8');
    const slug = name.replace(/\.md$/, '');
    return parseMarkdownNotebook(slug, `notebooks/${name}`, content);
  });
}

/**
 * Renders the 100% static, self-contained HTML5 Game DNA Interactive Notebook Portal.
 * Bundles all curated notebooks plus a compact index of all 128 Game DNA elements so
 * users can browse, search, compose Baskets, and execute live Canvas2D mechanic labs
 * directly in the browser on GitHub Pages.
 */
export function renderGameDnaPortalHtml(
  notebooks: readonly ParsedNotebook[],
  options: GameDnaPortalOptions = {},
): string {
  const catalog = options.catalog ?? loadCatalog();
  const compactCatalog = catalog.elements.map((e) => ({
    id: e.id,
    code: e.code,
    name: e.name,
    category: e.category,
    family: e.family,
    oneLiner: e.oneLiner,
    coords: e.interfaces.coords ?? 'any',
    layer: e.interfaces.layer ?? 'fx',
    module: e.module,
    params: e.params.slice(0, 6).map((p) => ({ key: p.key, label: p.label, default: p.default })),
  }));

  const title = escapeHtmlAttr(options.title ?? 'Awesome-OS Game DNA — Interactive Notebook Lab');
  const subtitle = escapeHtmlAttr(
    options.subtitle ??
      `${catalog.count} Composable Game Mechanics · Powered by awesome-os/cap-notebook`,
  );
  const repoUrl = escapeHtmlAttr(options.repoUrl ?? 'https://github.com/awesome-os/cap-game-dna');
  const notebooksJson = serializeForInlineScript(notebooks);
  const catalogJson = serializeForInlineScript(compactCatalog);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${title}</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { height: 100%; background: #070d19; color: #e2e8f0; font-family: system-ui, -apple-system, 'Segoe UI', sans-serif; }
  body { display: grid; grid-template-columns: 300px 1fr; grid-template-rows: auto 1fr; overflow: hidden; }
  awesome-os-nav { grid-column: 1 / -1; }
  aside {
    background: rgba(11, 19, 36, 0.94);
    backdrop-filter: blur(16px);
    border-right: 1px solid #1e293b;
    padding: 18px 16px;
    display: flex;
    flex-direction: column;
    gap: 12px;
    overflow-y: auto;
  }
  .brand { font-size: 16px; font-weight: 800; color: #38bdf8; letter-spacing: -0.01em; }
  .sub { font-size: 11px; color: #94a3b8; margin-top: 3px; line-height: 1.4; }
  .section-lbl { font-size: 10px; text-transform: uppercase; letter-spacing: 0.08em; color: #64748b; font-weight: 700; margin-top: 4px; }
  .nav-btn {
    text-align: left;
    background: #0f172a;
    color: #cbd5e1;
    border: 1px solid #1e293b;
    border-radius: 9px;
    padding: 10px 12px;
    cursor: pointer;
    font-size: 13px;
    font-weight: 600;
    transition: border-color 140ms ease, background 140ms ease;
  }
  .nav-btn:hover, .nav-btn.active { border-color: #38bdf8; background: #13223b; color: #fff; }
  .nav-file { display: block; font-size: 10.5px; color: #64748b; font-family: ui-monospace, Consolas, monospace; margin-top: 4px; }
  .aside-footer { margin-top: auto; padding-top: 12px; border-top: 1px solid #1e293b; font-size: 11px; color: #64748b; line-height: 1.5; }
  .aside-footer a { color: #38bdf8; text-decoration: none; font-weight: 600; }

  main { overflow-y: auto; padding: 28px 40px 64px; max-width: 1120px; width: 100%; }
  .md-cell { margin-bottom: 18px; line-height: 1.65; }
  .md-cell h1 { font-size: 27px; font-weight: 800; color: #f8fafc; margin-bottom: 10px; }
  .md-cell h2 { font-size: 18px; font-weight: 700; color: #38bdf8; margin: 24px 0 8px; border-bottom: 1px solid #1e293b; padding-bottom: 6px; }
  .md-cell h3 { font-size: 15px; font-weight: 700; color: #e2e8f0; margin: 14px 0 6px; }
  .md-cell p { color: #cbd5e1; font-size: 14px; margin-bottom: 8px; }
  .md-cell ul { margin: 6px 0 10px 20px; color: #cbd5e1; font-size: 14px; }
  .md-cell code { background: #1e293b; color: #7dd3fc; padding: 1px 5px; border-radius: 4px; font-family: ui-monospace, Consolas, monospace; font-size: 12.5px; }

  .code-cell {
    background: #0d1628;
    border: 1px solid #1e293b;
    border-radius: 12px;
    margin-bottom: 22px;
    overflow: hidden;
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.28);
  }
  .cell-hdr {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 10px;
    padding: 8px 12px;
    background: #111c33;
    border-bottom: 1px solid #1e293b;
    font-size: 12px;
  }
  .badge {
    font-size: 10px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    padding: 2px 8px;
    border-radius: 99px;
    background: #1e293b;
    color: #38bdf8;
  }
  .badge.server { color: #34d399; }
  .badge.static { color: #94a3b8; }
  .cell-actions { display: flex; align-items: center; gap: 6px; }
  .cell-actions button {
    background: #0284c7;
    color: #fff;
    border: 0;
    border-radius: 6px;
    padding: 4px 10px;
    font-size: 11.5px;
    font-weight: 700;
    cursor: pointer;
  }
  .cell-actions button.sec { background: #1e293b; color: #cbd5e1; }
  .cell-actions button:hover { filter: brightness(1.15); }

  .preview-box {
    padding: 16px;
    background: #060b16;
    border-bottom: 1px solid #1e293b;
    min-height: 64px;
    position: relative;
  }
  .output-pre {
    padding: 10px 14px;
    background: #040914;
    border-bottom: 1px solid #1e293b;
    font-family: ui-monospace, Consolas, monospace;
    font-size: 12px;
    color: #34d399;
    white-space: pre-wrap;
    max-height: 240px;
    overflow: auto;
  }
  .output-pre.err { color: #fb7185; }
  .output-pre.muted { color: #94a3b8; }
  .run-meta { font-size: 11px; color: #64748b; font-family: ui-monospace, Consolas, monospace; }
  textarea.code-ed {
    width: 100%;
    background: #0a1222;
    color: #e2e8f0;
    border: 0;
    padding: 12px 14px;
    font-family: ui-monospace, Consolas, monospace;
    font-size: 12.5px;
    line-height: 1.5;
    resize: vertical;
    outline: none;
    display: block;
  }
  pre.static-code {
    padding: 12px 14px;
    background: #0a1222;
    color: #cbd5e1;
    font-family: ui-monospace, Consolas, monospace;
    font-size: 12.5px;
    line-height: 1.5;
    overflow-x: auto;
  }
  @media (max-width: 820px) {
    body { grid-template-columns: 1fr; grid-template-rows: auto auto 1fr; overflow: auto; }
    aside { border-right: 0; border-bottom: 1px solid #1e293b; }
    main { padding: 20px; }
  }
</style>
</head>
<body>
<awesome-os-nav active="play" src="https://awesome-os.github.io/nav.json"></awesome-os-nav>
<aside>
  <div>
    <div class="brand">${title}</div>
    <div class="sub">${subtitle}</div>
  </div>
  <div class="section-lbl">Interactive Notebooks</div>
  <div id="nav-list" style="display:flex;flex-direction:column;gap:8px"></div>
  <div class="aside-footer">
    <div>Capability: <a href="${repoUrl}" target="_blank" rel="noopener">awesome-os/cap-game-dna</a></div>
    <div>Engine: <a href="https://awesome-os.github.io/cap-notebook/" target="_blank" rel="noopener">cap-notebook</a></div>
  </div>
</aside>
<main id="notebook-main"></main>
<script>
const NOTEBOOKS = ${notebooksJson};
const GAME_DNA_CATALOG = ${catalogJson};

// Built-in lightweight OsmiumCamera runtime so pan/zoom notebooks run 100% statically.
const OsmiumCamera = (() => {
  class ViewportCamera {
    constructor(opts = {}) {
      this.tx = opts.tx ?? 0;
      this.ty = opts.ty ?? 0;
      this.scale = opts.scale ?? 1;
      this.minScale = opts.minScale ?? 0.2;
      this.maxScale = opts.maxScale ?? 8;
    }
    screenToWorld(sx, sy) {
      return { x: (sx - this.tx) / this.scale, y: (sy - this.ty) / this.scale };
    }
    worldToScreen(wx, wy) {
      return { x: wx * this.scale + this.tx, y: wy * this.scale + this.ty };
    }
    panBy(dx, dy) { this.tx += dx; this.ty += dy; }
    zoomAt(sx, sy, factor) {
      const next = Math.min(this.maxScale, Math.max(this.minScale, this.scale * factor));
      const ratio = next / this.scale;
      this.tx = sx - (sx - this.tx) * ratio;
      this.ty = sy - (sy - this.ty) * ratio;
      this.scale = next;
    }
    fitRect(rect, viewW, viewH, pad = 16) {
      const availW = Math.max(1, viewW - pad * 2);
      const availH = Math.max(1, viewH - pad * 2);
      const s = Math.min(this.maxScale, Math.max(this.minScale, Math.min(availW / rect.width, availH / rect.height)));
      this.scale = s;
      this.tx = (viewW - rect.width * s) / 2 - rect.x * s;
      this.ty = (viewH - rect.height * s) / 2 - rect.y * s;
    }
    toSvgTransform() {
      return 'translate(' + this.tx.toFixed(2) + ' ' + this.ty.toFixed(2) + ') scale(' + this.scale.toFixed(4) + ')';
    }
  }
  function attachViewportCamera(el, opts = {}) {
    const camera = new ViewportCamera(opts);
    const emit = () => { if (typeof opts.onChange === 'function') opts.onChange(camera); };
    let dragging = false, lastX = 0, lastY = 0;
    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      camera.zoomAt(e.clientX - r.left, e.clientY - r.top, e.deltaY < 0 ? 1.15 : 1 / 1.15);
      emit();
    }, { passive: false });
    el.addEventListener('pointerdown', (e) => { dragging = true; lastX = e.clientX; lastY = e.clientY; el.style.cursor = 'grabbing'; });
    window.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      camera.panBy(e.clientX - lastX, e.clientY - lastY);
      lastX = e.clientX; lastY = e.clientY; emit();
    });
    window.addEventListener('pointerup', () => { if (!dragging) return; dragging = false; el.style.cursor = 'grab'; });
    return {
      camera,
      zoomBy(factor) { const r = el.getBoundingClientRect(); camera.zoomAt(r.width / 2, r.height / 2, factor); emit(); },
      fit(bounds, pad = 16) { const r = el.getBoundingClientRect(); camera.fitRect(bounds, r.width || 600, r.height || 300, pad); emit(); },
    };
  }
  return { ViewportCamera, attachViewportCamera };
})();

// Dynamic module loader for standalone Game DNA runtime scripts (./modules/<id>.js)
const _loadedModules = new Map();
function loadGameDnaModule(id) {
  if (_loadedModules.has(id)) return _loadedModules.get(id);
  const el = GAME_DNA_CATALOG.find((x) => x.id === id);
  const p = new Promise((resolve, reject) => {
    if (!el || !el.module) return resolve(null);
    const s = document.createElement('script');
    s.src = './' + el.module.file;
    s.onload = () => resolve(el.module.global ? window[el.module.global] : true);
    s.onerror = () => reject(new Error('Failed to load module ' + el.module.file));
    document.head.appendChild(s);
  });
  _loadedModules.set(id, p);
  return p;
}

const navList = document.getElementById('nav-list');
const mainEl = document.getElementById('notebook-main');
let activeCleanups = [];

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function renderNav() {
  navList.innerHTML = '';
  NOTEBOOKS.forEach((nb, idx) => {
    const btn = document.createElement('button');
    btn.className = 'nav-btn' + (idx === 0 ? ' active' : '');
    btn.innerHTML = esc(nb.title) + '<span class="nav-file">' + esc(nb.file) + '</span>';
    btn.onclick = () => {
      navList.querySelectorAll('.nav-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      openNotebook(nb);
    };
    navList.appendChild(btn);
  });
  if (NOTEBOOKS.length > 0) openNotebook(NOTEBOOKS[0]);
}

function openNotebook(nb) {
  for (const fn of activeCleanups) { try { fn(); } catch {} }
  activeCleanups = [];
  mainEl.innerHTML = '';
  for (const cell of nb.cells) {
    if (cell.kind === 'markdown') {
      const div = document.createElement('div');
      div.className = 'md-cell';
      div.innerHTML = cell.html;
      mainEl.appendChild(div);
      continue;
    }

    const wrap = document.createElement('div');
    wrap.className = 'code-cell';
    const isLive = cell.mode === 'live-js' || cell.mode === 'live-html';
    const isServer = cell.mode === 'server';

    const hdr = document.createElement('div');
    hdr.className = 'cell-hdr';
    hdr.innerHTML =
      '<div style="display:flex;gap:8px;align-items:center">' +
      '<span class="badge ' + esc(cell.mode) + '">' +
      (isLive ? 'LIVE LAB' : isServer ? 'NODE CAPABILITY' : esc(cell.lang)) +
      '</span><span style="color:#cbd5e1;font-weight:600">' + esc(cell.title || cell.id) + '</span></div>' +
      '<div class="cell-actions">' +
      (isLive ? '<span class="run-meta"></span><button class="run-btn">\u25b6 Run</button><button class="sec reset-btn">Reset</button>' : '') +
      '</div>';
    wrap.appendChild(hdr);

    if (isLive) {
      const previewBox = document.createElement('div');
      previewBox.className = 'preview-box';
      wrap.appendChild(previewBox);

      const outPre = document.createElement('pre');
      outPre.className = 'output-pre';
      outPre.style.display = 'none';
      wrap.appendChild(outPre);

      const editor = document.createElement('textarea');
      editor.className = 'code-ed';
      editor.value = cell.code;
      editor.rows = Math.min(20, Math.max(4, cell.code.split('\\n').length + 1));
      editor.spellcheck = false;
      wrap.appendChild(editor);

      const metaEl = hdr.querySelector('.run-meta');
      let cellCleanup = null;
      const runCell = async () => {
        if (cellCleanup) { try { cellCleanup(); } catch {} cellCleanup = null; }
        const t0 = performance.now();
        previewBox.innerHTML = '';
        outPre.style.display = 'none';
        outPre.className = 'output-pre';
        const logs = [];
        const log = (...args) => {
          logs.push(args.map((a) => typeof a === 'string' ? a : JSON.stringify(a, null, 2)).join(' '));
        };
        const onCleanup = (fn) => {
          cellCleanup = fn;
          activeCleanups.push(fn);
        };
        try {
          if (cell.mode === 'live-html') {
            previewBox.innerHTML = editor.value;
          } else {
            const AsyncFn = Object.getPrototypeOf(async function () {}).constructor;
            const fn = new AsyncFn(
              'root', 'log', 'OsmiumCamera', 'GAME_DNA_CATALOG', 'loadGameDnaModule', 'onCleanup',
              editor.value,
            );
            await fn(previewBox, log, OsmiumCamera, GAME_DNA_CATALOG, loadGameDnaModule, onCleanup);
          }
          if (logs.length > 0) {
            outPre.textContent = logs.join('\\n');
            outPre.style.display = 'block';
          }
          metaEl.textContent = (performance.now() - t0).toFixed(1) + ' ms';
        } catch (err) {
          outPre.className = 'output-pre err';
          outPre.textContent = String(err && err.stack ? err.stack : err);
          outPre.style.display = 'block';
          metaEl.textContent = 'error';
        }
      };

      hdr.querySelector('.run-btn').onclick = runCell;
      hdr.querySelector('.reset-btn').onclick = () => { editor.value = cell.code; runCell(); };
      mainEl.appendChild(wrap);
      runCell();
    } else {
      const pre = document.createElement('pre');
      pre.className = 'static-code';
      pre.textContent = cell.code;
      wrap.appendChild(pre);
      if (isServer) {
        const note = document.createElement('pre');
        note.className = 'output-pre muted';
        note.textContent = 'Node.js capability cell (execute locally via createGameDnaCapability()).';
        wrap.appendChild(note);
      }
      mainEl.appendChild(wrap);
    }
  }
}

renderNav();
</script>
<script src="https://awesome-os.github.io/nav.js" defer></script>
</body>
</html>
`;
}
